import { Grid } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, useMemo, useEffect } from 'react';
import * as THREE from 'three';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';

const MAX_RIPPLES = 6;

interface ShockwaveSlot {
  active: boolean;
  elapsed: number;
  duration: number;
  originX: number;
  originZ: number;
  maxRadius: number;
  intensity: number;
  color: THREE.Color;
}

const RIPPLE_VERTEX_SHADER = /* glsl */ `
  uniform float uScrollZ;
  uniform float uTime;
  uniform float uOverdrive;
  uniform vec4 uOrigins[${MAX_RIPPLES}];   // xy = (worldX, worldZ), z = currentRadius, w = intensity * fade
  uniform vec4 uParams[${MAX_RIPPLES}];    // x = ringWidth, y = progress (0..1), z = active (0/1), w = unused

  varying vec3 vDisplacedPos;
  varying vec2 vBaseFloorCoord;
  varying float vWaveLift;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vec2 origXZ = worldPosition.xz;

    // Pass UN-displaced floor grid coordinates so lines visibly bend & curve in 3D space
    vBaseFloorCoord = vec2(origXZ.x, origXZ.y - uScrollZ);

    float dispY = 0.0;
    vec2 dispXZ = vec2(0.0);

    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      if (uParams[i].z > 0.5) {
        vec2 origin = uOrigins[i].xy;
        float radius = uOrigins[i].z;
        float energy = uOrigins[i].w;
        float ringWidth = uParams[i].x;

        vec2 diff = origXZ - origin;
        float d = length(diff);
        float delta = d - radius;
        float wave = exp(-(delta * delta) / max(0.35, ringWidth * ringWidth * 1.15));

        dispY += wave * energy * 1.25;
        vec2 dir = d > 0.001 ? diff / d : vec2(0.0);
        dispXZ += dir * delta * wave * energy * 0.36;
      }
    }

    if (uOverdrive > 0.01) {
      dispY += sin((origXZ.y - uScrollZ) * 0.55 - uTime * 6.5) * 0.16 * uOverdrive;
    }

    worldPosition.y += dispY;
    worldPosition.xz += dispXZ;

    vDisplacedPos = worldPosition.xyz;
    vWaveLift = dispY;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const RIPPLE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uScrollZ;
  uniform float uTime;
  uniform float uOverdrive;
  uniform vec4 uOrigins[${MAX_RIPPLES}];   // xy = (worldX, worldZ), z = currentRadius, w = intensity * fade
  uniform vec4 uParams[${MAX_RIPPLES}];    // x = ringWidth, y = progress (0..1), z = active (0/1), w = unused
  uniform vec3 uColors[${MAX_RIPPLES}];

  varying vec3 vDisplacedPos;
  varying vec2 vBaseFloorCoord;
  varying float vWaveLift;

  void main() {
    // Evaluate grid lines & intersection nodes in UN-displaced space so lines warp physically with 3D vertices
    vec2 cellG = abs(fract(vBaseFloorCoord - 0.5) - 0.5) / (fwidth(vBaseFloorCoord) + 0.0001);
    float cellMask = 1.0 - min(min(cellG.x, cellG.y) / 1.5, 1.0);
    float cellNode = (1.0 - min(cellG.x / 1.85, 1.0)) * (1.0 - min(cellG.y / 1.85, 1.0));

    vec2 secCoord = vBaseFloorCoord / 5.0;
    vec2 secG = abs(fract(secCoord - 0.5) - 0.5) / (fwidth(secCoord) + 0.0001);
    float sectionMask = 1.0 - min(min(secG.x, secG.y) / 2.2, 1.0);
    float sectionNode = (1.0 - min(secG.x / 2.5, 1.0)) * (1.0 - min(secG.y / 2.5, 1.0));

    float gridMask = clamp(cellMask * 0.78 + sectionMask * 1.28, 0.0, 1.45);
    float nodeMask = clamp(cellNode * 0.90 + sectionNode * 1.40, 0.0, 1.55);

    // Distance fade matching the floor horizon
    float camDist = length(vDisplacedPos.xz - vec2(0.0, 6.0));
    float horizonFade = pow(clamp(1.0 - camDist / 48.0, 0.0, 1.0), 1.35);
    float crestLiftBoost = 1.0 + clamp(vWaveLift * 0.35, 0.0, 0.85);

    vec3 accumColor = vec3(0.0);
    float accumAlpha = 0.0;

    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      if (uParams[i].z > 0.5) {
        vec2 origin = uOrigins[i].xy;
        float radius = uOrigins[i].z;
        float energy = uOrigins[i].w;
        float ringWidth = uParams[i].x;

        float d = length(vDisplacedPos.xz - origin);
        float delta = d - radius;

        // Crisp expanding wavefront + razor-sharp leading crest + inner echo ring
        float wave = exp(-(delta * delta) / max(0.20, ringWidth * ringWidth * 0.72));
        float sharpRing = exp(-(delta * delta) / max(0.06, ringWidth * ringWidth * 0.16)) * 0.88;
        float echoDelta = d - radius * 0.72;
        float echo = exp(-(echoDelta * echoDelta) / max(0.25, ringWidth * ringWidth * 0.52)) * 0.50;

        float signal = (wave + sharpRing + echo) * energy * horizonFade;
        // Razor-crisp warped grid lines + vivid translucent energy sheet
        float floorPresence = signal * (0.24 + gridMask * 1.48);

        accumColor += uColors[i] * floorPresence * 2.4 * crestLiftBoost;
        // White-hot neon crest along warped grid lines & intersections
        accumColor += vec3(1.0) * sharpRing * (gridMask * 0.72 + nodeMask * 1.15) * energy * horizonFade;
        accumAlpha += floorPresence * 1.42;
      }
    }

    // Electric golden-cyan floor pulse whenever OVERDRIVE_ACTIVE > 0
    if (uOverdrive > 0.01) {
      float waveZ = sin(vBaseFloorCoord.y * 0.65 - uTime * 7.5) * 0.5 + 0.5;
      float radialPulse = sin(camDist * 0.85 - uTime * 9.0) * 0.5 + 0.5;
      vec3 odCyan = vec3(0.0, 0.96, 1.0);
      vec3 odGold = vec3(1.0, 0.84, 0.15);
      vec3 odCol = mix(odCyan, odGold, radialPulse * 0.55);
      float odSignal = uOverdrive * horizonFade * (0.28 + 0.48 * waveZ) * (0.14 + gridMask * 1.25);

      accumColor += odCol * odSignal * 1.65;
      accumColor += vec3(1.0) * nodeMask * uOverdrive * waveZ * horizonFade * 0.45;
      accumAlpha += odSignal * 0.88;
    }

    if (accumAlpha < 0.004) discard;
    gl_FragColor = vec4(accumColor, clamp(accumAlpha, 0.0, 0.96));
  }
`;

export const WireframeFloor = () => {
  const groupRef = useRef<THREE.Group>(null);
  const gridRef = useRef<THREE.Mesh>(null);
  const rippleMeshRef = useRef<THREE.Mesh>(null);

  const colors = useMemo(() => ({
    safe: { section: new THREE.Color('#00AA38'), cell: new THREE.Color('#0C6E28') },
    warning: { section: new THREE.Color('#C87800'), cell: new THREE.Color('#E89A12') },
    critical: { section: new THREE.Color('#B5002A'), cell: new THREE.Color('#FF1744') },
    sandbox: { section: new THREE.Color('#0066AA'), cell: new THREE.Color('#00E0FF') },
    overdriveSection: new THREE.Color('#00F0FF'),
    overdriveCell: new THREE.Color('#FFD700'),
    meltdownSection: new THREE.Color('#FF5A00'),
    meltdownCell: new THREE.Color('#FF1744'),
  }), []);

  const currentSectionColor = useRef(new THREE.Color(colors.safe.section));
  const currentCellColor = useRef(new THREE.Color(colors.safe.cell));
  const finalSectionColor = useRef(new THREE.Color(colors.safe.section));
  const finalCellColor = useRef(new THREE.Color(colors.safe.cell));

  // Global grid emissive pulse driven by shockwaves + Overdrive
  const pulseEnergyRef = useRef(0);
  const overdriveLevelRef = useRef(0);
  const meltdownLevelRef = useRef(0);
  const pulseColorRef = useRef(new THREE.Color('#00F0FF'));
  const incomingColorRef = useRef(new THREE.Color('#00F0FF'));
  const nextSlotRef = useRef(0);

  const shockwavesRef = useRef<ShockwaveSlot[]>(
    Array.from({ length: MAX_RIPPLES }, () => ({
      active: false,
      elapsed: 0,
      duration: 0.9,
      originX: 0,
      originZ: -6,
      maxRadius: 18,
      intensity: 1,
      color: new THREE.Color('#00F0FF'),
    }))
  );

  const rippleMaterial = useMemo(() => {
    const origins = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, -6, 0, 0));
    const params = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(1.5, 0, 0, 0));
    const colorUniforms = Array.from({ length: MAX_RIPPLES }, () => new THREE.Color('#00F0FF'));

    const mat = new THREE.ShaderMaterial({
      vertexShader: RIPPLE_VERTEX_SHADER,
      fragmentShader: RIPPLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uScrollZ: { value: 0 },
        uTime: { value: 0 },
        uOverdrive: { value: 0 },
        uOrigins: { value: origins },
        uParams: { value: params },
        uColors: { value: colorUniforms },
      },
    });
    return mat;
  }, []);

  useEffect(() => {
    const unsub = GameEventBus.subscribe(GameEvents.SHOCKWAVE, (payload) => {
      const intensity = THREE.MathUtils.clamp(payload.intensity ?? 1.0, 0.35, 1.65);
      const radius = Math.max(8, payload.radius || 12);

      // Parse shockwave color safely
      try {
        incomingColorRef.current.set(payload.color || '#00F0FF');
      } catch {
        incomingColorRef.current.set('#00F0FF');
      }

      // Trigger global floor pulse
      pulseEnergyRef.current = Math.min(1.5, Math.max(pulseEnergyRef.current * 0.65, 0) + intensity * 0.9);
      pulseColorRef.current.lerp(incomingColorRef.current, 0.82);

      // Activate next pooled radial ripple slot
      const slot = shockwavesRef.current[nextSlotRef.current];
      nextSlotRef.current = (nextSlotRef.current + 1) % MAX_RIPPLES;

      slot.active = true;
      slot.elapsed = 0;
      slot.duration = THREE.MathUtils.clamp(0.7 + radius * 0.028, 0.75, 1.35);
      slot.originX = THREE.MathUtils.clamp((payload.x || 0) * 0.65, -14, 14);
      slot.originZ = THREE.MathUtils.clamp(-(payload.y || 0) * 0.9 - 4, -20, 6);
      slot.maxRadius = THREE.MathUtils.clamp(radius * 1.55, 12, 38);
      slot.intensity = intensity;
      slot.color.copy(incomingColorRef.current);
    });

    return () => {
      unsub();
      rippleMaterial.dispose();
    };
  }, [rippleMaterial]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const elapsed = state.clock.elapsedTime;
    const isOverdrive = GameStream.get('OVERDRIVE_ACTIVE') > 0;
    overdriveLevelRef.current = THREE.MathUtils.lerp(
      overdriveLevelRef.current,
      isOverdrive ? 1.0 : 0.0,
      Math.min(1, dt * 8.0)
    );

    const speed = isOverdrive ? 1.15 : 0.55;
    const scrollZ = (elapsed * speed) % 5;

    // 1. INDEPENDENT MOVEMENT
    // Driven by real-time clock, ignores game pause/game over states
    if (groupRef.current) {
      groupRef.current.position.z = scrollZ;
    }

    // 2. STATE-BASED COLORING
    const { systemIntegrity, isZenMode } = useGameStore.getState();
    const bootState = useStore.getState().bootState;

    if (isZenMode) {
      // Prismatic Flow for Zen
      const time = elapsed * 0.1;
      currentSectionColor.current.setHSL(time % 1, 0.85, 0.28);
      currentCellColor.current.setHSL((time + 0.1) % 1, 0.9, 0.5);
    } else {
      // Strict Priority: Sandbox -> Critical (Game Over) -> Warning -> Safe
      let target = colors.safe;

      if (bootState === 'sandbox') {
        target = colors.sandbox;
      } else if (systemIntegrity <= 0) {
        target = colors.critical; // Game Over / Purge Wait
      } else if (systemIntegrity < 30) {
        target = colors.critical;
      } else if (systemIntegrity < 60) {
        target = colors.warning;
      }

      // Smooth Lerp
      currentSectionColor.current.lerp(target.section, dt * 3.0);
      currentCellColor.current.lerp(target.cell, dt * 3.0);
    }

    // 3. SHOCKWAVE PULSE DECAY & RADIAL RIPPLE UPDATE
    if (pulseEnergyRef.current > 0.001) {
      pulseEnergyRef.current *= Math.exp(-dt * 3.0);
      if (pulseEnergyRef.current < 0.001) pulseEnergyRef.current = 0;
    }

    const pulseEnergy = pulseEnergyRef.current;
    const odLevel = overdriveLevelRef.current;
    finalSectionColor.current.copy(currentSectionColor.current);
    finalCellColor.current.copy(currentCellColor.current);

    if (odLevel > 0.01) {
      const odPulse = 0.5 + 0.5 * Math.sin(elapsed * 8.5);
      finalSectionColor.current.lerp(colors.overdriveSection, odLevel * (0.45 + 0.25 * odPulse));
      finalCellColor.current.lerp(colors.overdriveCell, odLevel * (0.3 + 0.25 * (1 - odPulse)));
    }

    // Boss SYSTEM_MELTDOWN (phase 3): floor runs molten
    const meltdown = !isZenMode && GameStream.get('BOSS_PHASE') >= 3 && GameStream.get('BOSS_HP') > 0;
    meltdownLevelRef.current = THREE.MathUtils.lerp(meltdownLevelRef.current, meltdown ? 1 : 0, Math.min(1, dt * 3.0));
    if (meltdownLevelRef.current > 0.01) {
      const m = meltdownLevelRef.current;
      const heat = 0.5 + 0.5 * Math.sin(elapsed * 6.0);
      finalSectionColor.current.lerp(colors.meltdownSection, m * (0.55 + 0.25 * heat));
      finalCellColor.current.lerp(colors.meltdownCell, m * 0.5);
    }

    // Low SYSTEM_INTEGRITY: alarm pulse that quickens as the OS approaches failure
    if (!isZenMode && bootState !== 'sandbox' && systemIntegrity > 0 && systemIntegrity < 45) {
      const danger = 1 - systemIntegrity / 45;
      const alarm = 0.5 + 0.5 * Math.sin(elapsed * Math.PI * (1.6 + danger * 3.2));
      finalSectionColor.current.multiplyScalar(1 + alarm * danger * 0.9);
      finalCellColor.current.multiplyScalar(1 + alarm * danger * 0.6);
    }

    if (pulseEnergy > 0.001) {
      const sectionBlend = Math.min(0.9, pulseEnergy * 0.72);
      const cellBlend = Math.min(0.95, pulseEnergy * 0.85);
      finalSectionColor.current.lerp(pulseColorRef.current, sectionBlend);
      finalCellColor.current.lerp(pulseColorRef.current, cellBlend);
      // Emissive luminance boost
      finalSectionColor.current.multiplyScalar(1 + pulseEnergy * 0.65);
      finalCellColor.current.multiplyScalar(1 + pulseEnergy * 0.55);
    }

    if (gridRef.current && gridRef.current.material) {
      const mat = gridRef.current.material as THREE.ShaderMaterial;
      if (mat.uniforms?.sectionColor) mat.uniforms.sectionColor.value.copy(finalSectionColor.current);
      if (mat.uniforms?.cellColor) mat.uniforms.cellColor.value.copy(finalCellColor.current);
      if (mat.uniforms?.sectionThickness) mat.uniforms.sectionThickness.value = 1.45 + pulseEnergy * 1.05 + odLevel * 0.35;
      if (mat.uniforms?.cellThickness) mat.uniforms.cellThickness.value = 1.2 + pulseEnergy * 0.55 + odLevel * 0.25;
      if (mat.uniforms?.fadeDistance) mat.uniforms.fadeDistance.value = 42 + pulseEnergy * 12 + odLevel * 6;
    }

    // Update radial ripple shader uniforms (zero GC)
    const origins = rippleMaterial.uniforms.uOrigins.value as THREE.Vector4[];
    const params = rippleMaterial.uniforms.uParams.value as THREE.Vector4[];
    const colorUniforms = rippleMaterial.uniforms.uColors.value as THREE.Color[];
    let anyActive = false;

    for (let i = 0; i < MAX_RIPPLES; i++) {
      const slot = shockwavesRef.current[i];
      if (!slot.active) {
        params[i].z = 0;
        continue;
      }

      slot.elapsed += dt;
      const t = slot.elapsed / slot.duration;
      if (t >= 1) {
        slot.active = false;
        params[i].z = 0;
        continue;
      }

      anyActive = true;
      // Fast ease-out radial expansion
      const eased = 1 - Math.pow(1 - t, 2.3);
      const currentRadius = eased * slot.maxRadius;
      // Crisp fade-in then graceful tail fade-out
      const fade = Math.sin(Math.min(1, t * 6.0) * (Math.PI * 0.5)) * Math.pow(1 - t, 1.35);
      const ringWidth = 1.15 + eased * 2.1;

      origins[i].set(slot.originX, slot.originZ, currentRadius, slot.intensity * fade * 1.35);
      params[i].set(ringWidth, t, 1, 0);
      colorUniforms[i].copy(slot.color);
    }

    rippleMaterial.uniforms.uScrollZ.value = scrollZ;
    rippleMaterial.uniforms.uTime.value = elapsed;
    rippleMaterial.uniforms.uOverdrive.value = odLevel;

    if (rippleMeshRef.current) {
      rippleMeshRef.current.visible = anyActive || odLevel > 0.01;
    }
  });

  return (
    <>
      <group ref={groupRef} position={[0, -2, 0]}>
        <group position={[0, 0, -10]}>
          <Grid
            ref={gridRef}
            renderOrder={-1}
            infiniteGrid
            args={[72, 72]}
            cellSize={1}
            sectionSize={5}
            fadeDistance={42}
            fadeStrength={1.8}
            sectionColor="#00AA38"
            cellColor="#0C6E28"
            sectionThickness={1.45}
            cellThickness={1.2}
          />
        </group>
      </group>

      {/* Additive Shockwave Ripple & Overdrive Pulse Layer aligned to floor grid */}
      <mesh
        ref={rippleMeshRef}
        visible={false}
        position={[0, -1.98, -8]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={0}
        material={rippleMaterial}
        frustumCulled={false}
      >
        <planeGeometry args={[84, 62, 112, 84]} />
      </mesh>
    </>
  );
};
