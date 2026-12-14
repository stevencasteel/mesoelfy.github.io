import { Grid } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, useMemo, useEffect } from 'react';
import * as THREE from 'three';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

const MAX_RIPPLES = 4;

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
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const RIPPLE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uScrollZ;
  uniform vec4 uOrigins[${MAX_RIPPLES}];   // xy = (worldX, worldZ), z = currentRadius, w = intensity * fade
  uniform vec4 uParams[${MAX_RIPPLES}];    // x = ringWidth, y = progress (0..1), z = active (0/1), w = unused
  uniform vec3 uColors[${MAX_RIPPLES}];
  varying vec3 vWorldPos;

  float gridLine(vec2 coord, float size, float width) {
    vec2 g = abs(fract(coord / size - 0.5) - 0.5) / (fwidth(coord / size) + 0.0001);
    float line = min(g.x, g.y);
    return 1.0 - min(line / width, 1.0);
  }

  void main() {
    vec2 floorCoord = vec2(vWorldPos.x, vWorldPos.z - uScrollZ);
    float cellMask = gridLine(floorCoord, 1.0, 1.35);
    float sectionMask = gridLine(floorCoord, 5.0, 1.85);
    float gridMask = clamp(cellMask * 0.55 + sectionMask * 0.95, 0.0, 1.0);

    // Distance fade matching the floor horizon
    float camDist = length(vWorldPos.xz - vec2(0.0, 6.0));
    float horizonFade = pow(clamp(1.0 - camDist / 38.0, 0.0, 1.0), 1.6);

    vec3 accumColor = vec3(0.0);
    float accumAlpha = 0.0;

    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      if (uParams[i].z > 0.5) {
        vec2 origin = uOrigins[i].xy;
        float radius = uOrigins[i].z;
        float energy = uOrigins[i].w;
        float ringWidth = uParams[i].x;

        float d = length(vWorldPos.xz - origin);
        float delta = d - radius;

        // Crisp expanding wavefront + soft inner echo ring
        float wave = exp(-(delta * delta) / max(0.25, ringWidth * ringWidth));
        float echoDelta = d - radius * 0.72;
        float echo = exp(-(echoDelta * echoDelta) / max(0.35, ringWidth * ringWidth * 0.7)) * 0.42;

        float signal = (wave + echo) * energy * horizonFade;
        // Illuminate grid lines strongly + subtle translucent floor glow
        float floorPresence = signal * (0.22 + gridMask * 1.15);

        accumColor += uColors[i] * floorPresence;
        accumAlpha += floorPresence;
      }
    }

    if (accumAlpha < 0.004) discard;
    gl_FragColor = vec4(accumColor, clamp(accumAlpha, 0.0, 0.92));
  }
`;

export const WireframeFloor = () => {
  const groupRef = useRef<THREE.Group>(null);
  const gridRef = useRef<THREE.Mesh>(null);
  const rippleMeshRef = useRef<THREE.Mesh>(null);

  const colors = useMemo(() => ({
    safe: { section: new THREE.Color('#003300'), cell: new THREE.Color('#044d0f') },
    warning: { section: new THREE.Color('#4d3300'), cell: new THREE.Color('#d48806') },
    critical: { section: new THREE.Color('#4d0000'), cell: new THREE.Color('#ff003c') },
    sandbox: { section: new THREE.Color('#001a33'), cell: new THREE.Color('#00F0FF') },
  }), []);

  const currentSectionColor = useRef(new THREE.Color(colors.safe.section));
  const currentCellColor = useRef(new THREE.Color(colors.safe.cell));
  const finalSectionColor = useRef(new THREE.Color(colors.safe.section));
  const finalCellColor = useRef(new THREE.Color(colors.safe.cell));

  // Global grid emissive pulse driven by shockwaves
  const pulseEnergyRef = useRef(0);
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

    return new THREE.ShaderMaterial({
      vertexShader: RIPPLE_VERTEX_SHADER,
      fragmentShader: RIPPLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uScrollZ: { value: 0 },
        uOrigins: { value: origins },
        uParams: { value: params },
        uColors: { value: colorUniforms },
      },
    });
  }, []);

  useEffect(() => {
    const unsub = GameEventBus.subscribe(GameEvents.SHOCKWAVE, (payload) => {
      const intensity = THREE.MathUtils.clamp(payload.intensity ?? 1.0, 0.25, 1.5);
      const radius = Math.max(6, payload.radius || 12);

      // Parse shockwave color safely
      try {
        incomingColorRef.current.set(payload.color || '#00F0FF');
      } catch {
        incomingColorRef.current.set('#00F0FF');
      }

      // Trigger global floor pulse
      pulseEnergyRef.current = Math.min(1.4, Math.max(pulseEnergyRef.current * 0.65, 0) + intensity * 0.85);
      pulseColorRef.current.lerp(incomingColorRef.current, 0.8);

      // Activate next pooled radial ripple slot
      const slot = shockwavesRef.current[nextSlotRef.current];
      nextSlotRef.current = (nextSlotRef.current + 1) % MAX_RIPPLES;

      slot.active = true;
      slot.elapsed = 0;
      slot.duration = THREE.MathUtils.clamp(0.65 + radius * 0.025, 0.7, 1.3);
      slot.originX = THREE.MathUtils.clamp((payload.x || 0) * 0.65, -14, 14);
      slot.originZ = THREE.MathUtils.clamp(-(payload.y || 0) * 0.9 - 4, -20, 6);
      slot.maxRadius = THREE.MathUtils.clamp(radius * 1.45, 10, 34);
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
    const speed = 0.5;
    const scrollZ = (state.clock.elapsedTime * speed) % 5;

    // 1. INDEPENDENT MOVEMENT
    // Driven by real-time clock, ignores game pause/game over states
    if (groupRef.current) {
      // RESTORED ORIGINAL SPEED (Was 0.5 in WorldSystem)
      groupRef.current.position.z = scrollZ;
    }

    // 2. STATE-BASED COLORING
    const { systemIntegrity, isZenMode } = useGameStore.getState();
    const bootState = useStore.getState().bootState;

    if (isZenMode) {
      // Prismatic Flow for Zen
      const time = state.clock.elapsedTime * 0.1;
      currentSectionColor.current.setHSL(time % 1, 0.8, 0.1);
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
      pulseEnergyRef.current *= Math.exp(-dt * 3.4);
      if (pulseEnergyRef.current < 0.001) pulseEnergyRef.current = 0;
    }

    const pulseEnergy = pulseEnergyRef.current;
    finalSectionColor.current.copy(currentSectionColor.current);
    finalCellColor.current.copy(currentCellColor.current);

    if (pulseEnergy > 0.001) {
      const sectionBlend = Math.min(0.85, pulseEnergy * 0.65);
      const cellBlend = Math.min(0.95, pulseEnergy * 0.8);
      finalSectionColor.current.lerp(pulseColorRef.current, sectionBlend);
      finalCellColor.current.lerp(pulseColorRef.current, cellBlend);
      // Emissive luminance boost
      finalSectionColor.current.multiplyScalar(1 + pulseEnergy * 0.55);
      finalCellColor.current.multiplyScalar(1 + pulseEnergy * 0.45);
    }

    if (gridRef.current && gridRef.current.material) {
      const mat = gridRef.current.material as THREE.ShaderMaterial;
      if (mat.uniforms?.sectionColor) mat.uniforms.sectionColor.value.copy(finalSectionColor.current);
      if (mat.uniforms?.cellColor) mat.uniforms.cellColor.value.copy(finalCellColor.current);
      if (mat.uniforms?.sectionThickness) mat.uniforms.sectionThickness.value = 1.2 + pulseEnergy * 0.95;
      if (mat.uniforms?.cellThickness) mat.uniforms.cellThickness.value = 1.1 + pulseEnergy * 0.45;
      if (mat.uniforms?.fadeDistance) mat.uniforms.fadeDistance.value = 30 + pulseEnergy * 10;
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
      const eased = 1 - Math.pow(1 - t, 2.4);
      const currentRadius = eased * slot.maxRadius;
      // Smooth fade-in then graceful tail fade-out
      const fade = Math.sin(Math.min(1, t * 5.0) * (Math.PI * 0.5)) * Math.pow(1 - t, 1.5);
      const ringWidth = 1.1 + eased * 1.9;

      origins[i].set(slot.originX, slot.originZ, currentRadius, slot.intensity * fade * 1.15);
      params[i].set(ringWidth, t, 1, 0);
      colorUniforms[i].copy(slot.color);
    }

    rippleMaterial.uniforms.uScrollZ.value = scrollZ;
    if (rippleMeshRef.current) {
      rippleMeshRef.current.visible = anyActive;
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
            args={[60, 60]}
            cellSize={1}
            sectionSize={5}
            fadeDistance={30}
            fadeStrength={2.5}
            sectionColor="#003300"
            cellColor="#044d0f"
            sectionThickness={1.2}
            cellThickness={1.1}
          />
        </group>
      </group>

      {/* Additive Shockwave Ripple Layer aligned to floor grid */}
      <mesh
        ref={rippleMeshRef}
        visible={false}
        position={[0, -1.98, -8]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={0}
        material={rippleMaterial}
        frustumCulled={false}
      >
        <planeGeometry args={[72, 72]} />
      </mesh>
    </>
  );
};
