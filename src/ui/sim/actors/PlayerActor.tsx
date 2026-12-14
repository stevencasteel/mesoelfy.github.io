import { useRef, useMemo, useEffect, useLayoutEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { GAME_THEME } from '@/ui/sim/config/theme';
import { Tag } from '@/engine/ecs/types';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { IInteractionSystem } from '@/engine/interfaces';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { GameEvents } from '@/engine/signals/GameEvents';
import { useGameContext } from '@/engine/state/GameContext';
import { PALETTE } from '@/engine/config/Palette';
import { GAME_MATH } from '@/engine/config/constants/MathConstants';
import { GameStream } from '@/engine/state/GameStream';
import { useGameStream } from '@/ui/hooks/useGameStream';
import * as THREE from 'three';

const DASH_GHOST_COUNT = 6;
const GHOST_LIFETIME = 0.58;
const SHIP_SCALE_BASE = 1.0;

interface DashGhost {
  active: boolean;
  x: number;
  y: number;
  rotation: number;
  age: number;
  maxAge: number;
}

const lerpAngle = (current: number, target: number, t: number): number => {
  const diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return current + diff * t;
};

// Unmistakably asymmetric long-prow needle-nose delta interceptor pointing along +Y
const createFighterHullGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.12);         // razor elongated prow tip
  shape.lineTo(0.13, 0.44);      // sleek forward fuselage cheek
  shape.lineTo(0.24, 0.16);      // forward wing-root shoulder
  shape.lineTo(0.78, -0.58);     // aggressive swept rear delta wingtip
  shape.lineTo(0.62, -0.68);     // clipped trailing wingtip
  shape.lineTo(0.32, -0.40);     // inner trailing sweep into engine nacelle
  shape.lineTo(0.27, -0.52);     // right engine exhaust shroud
  shape.lineTo(0.13, -0.45);     // right engine nozzle inner edge
  shape.lineTo(0, -0.28);        // deep rear central engine notch
  shape.lineTo(-0.13, -0.45);    // left engine nozzle inner edge
  shape.lineTo(-0.27, -0.52);    // left engine exhaust shroud
  shape.lineTo(-0.32, -0.40);    // inner trailing sweep
  shape.lineTo(-0.62, -0.68);    // clipped left trailing wingtip
  shape.lineTo(-0.78, -0.58);    // aggressive swept left delta wingtip
  shape.lineTo(-0.24, 0.16);     // left forward wing-root shoulder
  shape.lineTo(-0.13, 0.44);     // left forward fuselage cheek
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Layered inner dorsal spine accent for razor geometric relief
const createFighterSpineGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.96);
  shape.lineTo(0.095, 0.24);
  shape.lineTo(0.46, -0.42);
  shape.lineTo(0.18, -0.34);
  shape.lineTo(0, -0.24);
  shape.lineTo(-0.18, -0.34);
  shape.lineTo(-0.46, -0.42);
  shape.lineTo(-0.095, 0.24);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Glowing elongated white-cyan interceptor cockpit canopy
const createCockpitCoreGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.62);
  shape.lineTo(0.10, 0.18);
  shape.lineTo(0.06, -0.10);
  shape.lineTo(0, -0.18);
  shape.lineTo(-0.06, -0.10);
  shape.lineTo(-0.10, 0.18);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Outer pulsing afterburner flame cone extending from engine nozzle (y=-0.45) down to -1.18
const createThrusterFlameGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.02);
  shape.lineTo(0.105, -0.10);
  shape.lineTo(0.065, -0.36);
  shape.lineTo(0, -0.73);
  shape.lineTo(-0.065, -0.36);
  shape.lineTo(-0.105, -0.10);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// White-cyan inner afterburner plasma core cone
const createThrusterCoreGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.01);
  shape.lineTo(0.055, -0.07);
  shape.lineTo(0, -0.46);
  shape.lineTo(-0.055, -0.07);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Crisp outer cyber-reticle framing the delta interceptor
const createReticleGeo = () => {
  const pts = 4, oR = 0.96, iR = 0.74, iF = 0.54, tA = 0.55;
  const shape = new THREE.Shape(), step = (Math.PI * 2) / pts;
  for (let i = 0; i < pts; i++) {
    const theta = i * step, tip = theta - tA;
    if (i === 0) shape.moveTo(Math.cos(tip) * oR, Math.sin(tip) * oR);
    else shape.lineTo(Math.cos(tip) * oR, Math.sin(tip) * oR);
    shape.lineTo(Math.cos(theta + step / 2) * (oR * (1 - iF)), Math.sin(theta + step / 2) * (oR * (1 - iF)));
  }
  const hole = new THREE.Path();
  for (let i = 0; i < pts; i++) {
    const theta = i * step, tip = theta - (tA * 0.5);
    if (i === 0) hole.moveTo(Math.cos(tip) * iR, Math.sin(tip) * iR);
    else hole.lineTo(Math.cos(tip) * iR, Math.sin(tip) * iR);
    hole.lineTo(Math.cos(theta + step / 2) * (iR * (1 - iF)), Math.sin(theta + step / 2) * (iR * (1 - iF)));
  }
  shape.holes.push(hole);
  return new THREE.ShapeGeometry(shape);
};

const createForkedChevronGeo = (tipCount: number) => {
  const shape = new THREE.Shape();
  const rTip = 1.24;
  const rValley = 1.14;
  const spread = GAME_MATH.WEAPON_SPREAD_BASE;
  const startAngle = (Math.PI / 2) + ((tipCount - 1) * spread / 2);
  const pt = (r: number, a: number) => [r * Math.cos(a), r * Math.sin(a)];

  const pStartBase = pt(rValley, startAngle + (spread * 0.4));
  shape.moveTo(pStartBase[0], pStartBase[1]);

  for (let i = 0; i < tipCount; i++) {
    const angle = startAngle - (i * spread);
    const pTip = pt(rTip, angle);
    shape.lineTo(pTip[0], pTip[1]);
    if (i < tipCount - 1) {
      const pValley = pt(rValley, angle - (spread / 2));
      shape.lineTo(pValley[0], pValley[1]);
    }
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Razor-sharp geometric chevron halo ring for Overdrive Surge (NO blurry radial blobs)
const createOverdriveChevronRingGeo = (
  segments: number,
  innerR: number,
  outerR: number,
  arcHalfSpan: number,
  wingSpike: number
) => {
  const shapes: THREE.Shape[] = [];
  const step = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i++) {
    const center = i * step;
    const a0 = center - arcHalfSpan;
    const a1 = center + arcHalfSpan;
    const s = new THREE.Shape();
    s.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    s.lineTo(Math.cos(center) * (innerR + wingSpike * 0.35), Math.sin(center) * (innerR + wingSpike * 0.35));
    s.lineTo(Math.cos(a1) * innerR, Math.sin(a1) * innerR);
    s.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    s.lineTo(Math.cos(center) * (outerR + wingSpike), Math.sin(center) * (outerR + wingSpike));
    s.lineTo(Math.cos(a0) * outerR, Math.sin(a0) * outerR);
    s.closePath();
    shapes.push(s);
  }
  return new THREE.ShapeGeometry(shapes);
};

const SnifferOverlayShader = {
  vertex: `
    varying vec2 vPos;
    void main() {
      vPos = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragment: `
    uniform float uLevel;
    uniform vec3 uColor;
    uniform float uTime;
    varying vec2 vPos;
    #define PI 3.14159265359
    void main() {
      float angle = atan(vPos.y, vPos.x);
      float correctedAngle = angle + 0.55;
      if (correctedAngle < 0.0) correctedAngle += 2.0 * PI;
      float sectorRaw = floor((correctedAngle + (PI / 4.0)) / (PI / 2.0));
      int sector = int(mod(sectorRaw, 4.0));
      bool isActive = false;
      if (uLevel >= 1.0 && sector == 2) isActive = true;
      if (uLevel >= 2.0 && sector == 0) isActive = true;
      if (uLevel >= 3.0 && sector == 3) isActive = true;
      if (uLevel >= 4.0 && sector == 1) isActive = true;
      if (!isActive) discard;
      float dist = length(vPos);
      float mask = smoothstep(0.58, 0.94, dist);
      if (mask < 0.1) discard;
      float pulse = 0.85 + 0.15 * sin(uTime * 10.0);
      gl_FragColor = vec4(uColor * pulse, 1.0);
    }
  `
};

// Crisp additive forward laser sightline shader (y = +1.15 -> +4.20)
const SightlineShader = {
  vertex: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragment: `
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uTime;
    varying vec2 vUv;
    void main() {
      float distX = abs(vUv.x - 0.5) * 2.0;
      float filament = 1.0 - smoothstep(0.0, 0.28, distX);
      float sheath = 1.0 - smoothstep(0.14, 1.0, distX);
      float entry = smoothstep(0.0, 0.04, vUv.y);
      float tipFade = pow(max(0.0, 1.0 - vUv.y), 1.35);
      float shimmer = 0.90 + 0.10 * sin(vUv.y * 18.0 - uTime * 14.0);
      vec3 whiteGreen = vec3(0.88, 1.0, 0.92);
      vec3 beamColor = mix(uColor * 1.55, whiteGreen * 2.05, filament * (0.65 + 0.35 * (1.0 - vUv.y)));
      float alpha = (filament * 0.95 + sheath * 0.38) * entry * tipFade * shimmer * uOpacity;
      if (alpha < 0.005) discard;
      gl_FragColor = vec4(beamColor, alpha);
    }
  `
};

const fighterHullGeo = createFighterHullGeo();
const fighterEdgeGeo = new THREE.EdgesGeometry(fighterHullGeo);
const fighterSpineGeo = createFighterSpineGeo();
const cockpitCoreGeo = createCockpitCoreGeo();
const thrusterFlameGeo = createThrusterFlameGeo();
const thrusterCoreGeo = createThrusterCoreGeo();
const sightlineGeo = new THREE.PlaneGeometry(0.11, 3.05);
const reticleGeo = createReticleGeo();
const overdriveInnerGeo = createOverdriveChevronRingGeo(4, 1.04, 1.14, 0.44, 0.14);
const overdriveOuterGeo = createOverdriveChevronRingGeo(6, 1.28, 1.38, 0.28, 0.12);
const overdriveTrackGeo = new THREE.RingGeometry(1.18, 1.22, 48);

// --- COLOR PALETTE ---
const COL_BASE = new THREE.Color(GAME_THEME.turret.base); // Electric Green
const COL_REPAIR_PANEL = new THREE.Color(GAME_THEME.turret.repair); // Pink
const COL_HEAL_SELF = new THREE.Color(PALETTE.YELLOW.GOLD); // Bright Yellow
const COL_REBOOT = new THREE.Color('#8A7000'); // Dark Yellow
const COL_PANEL_REBOOT = new THREE.Color('#9E4EA5'); // Purple
const COL_DEAD = new THREE.Color('#FF003C'); // Critical Red
const COL_HIT = new THREE.Color('#FF003C');
const COL_RET_HEAL = new THREE.Color(PALETTE.PINK.DEEP);
const COL_DASH_CYAN = new THREE.Color('#00F0FF'); // EMP Phase Dash Cyan
const COL_THRUSTER_EMERALD = new THREE.Color('#00FFAA'); // Afterburner Emerald
const COL_OVERDRIVE_CYAN = new THREE.Color('#00FFFF'); // Overdrive Surge Cyan
const COL_OVERDRIVE_GOLD = new THREE.Color('#FFD700'); // Overdrive Gold
const COL_WHITE = new THREE.Color('#FFFFFF');

const SCRATCH_HSL = { h: 0, s: 0, l: 0 };
const GHOST_INDICES = [0, 1, 2, 3, 4, 5] as const;
const GHOST_FILL_COLORS = ['#00FF9D', '#00F8C4', '#00F4E2', '#00F0FF', '#1CF4FF', '#52FAFF'] as const;
const GHOST_EDGE_COLORS = ['#8CFFD4', '#A2FFE8', '#B8FFFF', '#CAFFFF', '#E0FFFF', '#F2FFFF'] as const;

export const PlayerActor = () => {
  const { registry, getSystem, events } = useGameContext();
  const containerRef = useRef<THREE.Group>(null);
  const shipGroupRef = useRef<THREE.Group>(null);
  const hullMeshRef = useRef<THREE.Mesh>(null);
  const hullEdgeRef = useRef<THREE.LineSegments>(null);
  const spineMeshRef = useRef<THREE.Mesh>(null);
  const sightlineRef = useRef<THREE.Mesh>(null);
  const thrusterLeftRef = useRef<THREE.Group>(null);
  const thrusterRightRef = useRef<THREE.Group>(null);
  const thrusterLeftOuterRef = useRef<THREE.Mesh>(null);
  const thrusterRightOuterRef = useRef<THREE.Mesh>(null);
  const reticleRef = useRef<THREE.Mesh>(null);
  const snifferRef = useRef<THREE.Mesh>(null);
  const forkRef = useRef<THREE.Mesh>(null);

  // Electric Overdrive counter-rotating halo refs
  const overdriveGroupRef = useRef<THREE.Group>(null);
  const overdriveInnerRef = useRef<THREE.Mesh>(null);
  const overdriveOuterRef = useRef<THREE.Mesh>(null);
  const overdriveTrackRef = useRef<THREE.Mesh>(null);

  // Crisp 6-ghost cyan/emerald Phase Dash afterimage refs (world-space)
  const ghostGroupRefs = useRef<(THREE.Group | null)[]>([null, null, null, null, null, null]);
  const ghostFillMatRefs = useRef<(THREE.MeshBasicMaterial | null)[]>([null, null, null, null, null, null]);
  const ghostEdgeMatRefs = useRef<(THREE.LineBasicMaterial | null)[]>([null, null, null, null, null, null]);
  const ghostBufferRef = useRef<DashGhost[]>(
    Array.from({ length: DASH_GHOST_COUNT }, () => ({
      active: false,
      x: 0,
      y: 0,
      rotation: 0,
      age: 0,
      maxAge: GHOST_LIFETIME,
    }))
  );
  const ghostWriteCursorRef = useRef(0);
  const lastGhostPosRef = useRef({ x: 0, y: 0, seeded: false });

  const introDone = useStore((s) => s.introDone);
  const isZenMode = useGameStore((state) => state.isZenMode);
  const snifferState = useGameStore((state) => state.sniffer);

  // REAL-TIME STATE SYNC
  const healthRef = useRef(100);
  useGameStream('PLAYER_HEALTH', (v) => {
    healthRef.current = v;
  });

  const [interactionCode, setInteractionCode] = useState(0);
  useGameStream('PLAYER_INTERACTION_STATE', setInteractionCode);

  const [purgeState, setPurgeState] = useState(0);
  useGameStream('PLAYER_PURGE_ACTIVE', setPurgeState);

  const [overdriveState, setOverdriveState] = useState(0);
  useGameStream('OVERDRIVE_ACTIVE', setOverdriveState);

  const animScale = useRef(0);
  const tempColor = useRef(new THREE.Color(GAME_THEME.turret.base));
  const spineColor = useRef(new THREE.Color('#D8FFCC'));
  const edgeColor = useRef(new THREE.Color('#FFFFFF'));
  const thrusterColor = useRef(new THREE.Color('#00F0FF'));
  const reticleColor = useRef(new THREE.Color(GAME_THEME.turret.base));
  const snifferColor = useRef(new THREE.Color('#00F0FF'));
  const trackColor = useRef(new THREE.Color('#00FFFF'));

  const hitFlash = useRef(0.0);
  const dashFlash = useRef(0.0);
  const zenStartTime = useRef(-1);
  const clockTimeRef = useRef(0);
  const lastFireTimeRef = useRef(-100);
  const targetAimAngle = useRef(0);
  const shipHeadingRef = useRef(0);
  const prevPosRef = useRef({ x: 0, y: 0, initialized: false });

  const forkGeo = useMemo(() => createForkedChevronGeo(1), []);

  const snifferMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      vertexShader: SnifferOverlayShader.vertex,
      fragmentShader: SnifferOverlayShader.fragment,
      uniforms: {
        uLevel: { value: 0 },
        uColor: { value: new THREE.Color(0, 0, 0) },
        uTime: { value: 0 },
      },
      transparent: true,
      blending: THREE.NormalBlending,
      depthTest: false,
      toneMapped: false,
    });
  }, []);

  const sightlineMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      vertexShader: SightlineShader.vertex,
      fragmentShader: SightlineShader.fragment,
      uniforms: {
        uColor: { value: new THREE.Color('#5EFF9E') },
        uOpacity: { value: 0.32 },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
  }, []);

  useEffect(() => {
    return () => {
      forkGeo.dispose();
      snifferMaterial.dispose();
      sightlineMaterial.dispose();
    };
  }, [forkGeo, snifferMaterial, sightlineMaterial]);

  useEffect(() => {
    const u1 = events.subscribe(GameEvents.PLAYER_HIT, () => {
      hitFlash.current = 1.0;
    });
    const u2 = events.subscribe(GameEvents.PLAYER_FIRED, (p) => {
      lastFireTimeRef.current = clockTimeRef.current;
      targetAimAngle.current = p.angle - Math.PI / 2;
    });
    const u3 = events.subscribe(GameEvents.PLAYER_DASH, (p) => {
      dashFlash.current = 1.0;
      const dx = p.toX - p.fromX;
      const dy = p.toY - p.fromY;
      const dashRot = Math.hypot(dx, dy) > 0.01 ? Math.atan2(dy, dx) - Math.PI / 2 : shipHeadingRef.current;
      shipHeadingRef.current = dashRot;

      // Populate all 6 staggered cyan/emerald interceptor afterimages along the blink trajectory
      const ghosts = ghostBufferRef.current;
      for (let i = 0; i < DASH_GHOST_COUNT; i++) {
        const frac = i / DASH_GHOST_COUNT; // 0/6 .. 5/6 from departure toward arrival
        const slot = ghosts[i];
        slot.active = true;
        slot.x = p.fromX + dx * frac;
        slot.y = p.fromY + dy * frac;
        slot.rotation = dashRot;
        slot.age = (DASH_GHOST_COUNT - 1 - i) * 0.032;
        slot.maxAge = GHOST_LIFETIME;
      }
      ghostWriteCursorRef.current = 0;
      lastGhostPosRef.current.x = p.toX;
      lastGhostPosRef.current.y = p.toY;
      lastGhostPosRef.current.seeded = true;
    });
    return () => {
      u1();
      u2();
      u3();
    };
  }, [events]);

  useLayoutEffect(() => {
    if (forkRef.current) forkRef.current.geometry = forkGeo;
  }, [forkGeo]);

  useFrame((state, delta) => {
    if (!containerRef.current || !shipGroupRef.current) return;

    const dt = Math.min(delta, 0.1);
    const time = state.clock.elapsedTime;
    clockTimeRef.current = time;

    // --- UPDATE WORLD-SPACE PHASE DASH GHOSTS ---
    const ghosts = ghostBufferRef.current;
    for (let i = 0; i < DASH_GHOST_COUNT; i++) {
      const slot = ghosts[i];
      const gGroup = ghostGroupRefs.current[i];
      if (!gGroup) continue;

      if (!slot.active) {
        gGroup.visible = false;
        continue;
      }

      slot.age += dt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        gGroup.visible = false;
        continue;
      }

      const progress = slot.age / slot.maxAge;
      const fade = Math.pow(1 - progress, 1.25);
      gGroup.visible = true;
      gGroup.position.set(slot.x, slot.y, -0.05);
      gGroup.rotation.z = slot.rotation;
      gGroup.scale.setScalar(SHIP_SCALE_BASE * (1.06 - progress * 0.14));

      const fillMat = ghostFillMatRefs.current[i];
      if (fillMat) fillMat.opacity = 0.48 * fade;
      const edgeMat = ghostEdgeMatRefs.current[i];
      if (edgeMat) edgeMat.opacity = 1.0 * fade;
    }

    // --- STATE CHECKS ---
    const isSysFail = useGameStore.getState().systemIntegrity <= 0;
    const isPlayerDead = healthRef.current <= 0;

    if (!isZenMode) zenStartTime.current = -1;
    else if (zenStartTime.current === -1) zenStartTime.current = time;

    const targetScale =
      introDone &&
      (isZenMode
        ? zenStartTime.current !== -1 && time > zenStartTime.current + 1.5
        : !isSysFail)
        ? 1
        : 0;
    animScale.current = THREE.MathUtils.lerp(animScale.current, targetScale, dt * 3.5);
    if (animScale.current < 0.01) {
      containerRef.current.visible = false;
      return;
    }
    containerRef.current.visible = true;

    if (hitFlash.current > 0) hitFlash.current = Math.max(0, hitFlash.current - dt * 4.0);
    if (dashFlash.current > 0) dashFlash.current = Math.max(0, dashFlash.current - dt * 4.5);

    const interaction = getSystem<IInteractionSystem>('InteractionSystem');
    const iState = interaction?.repairState || 'IDLE';

    // --- COLOR STATE LOGIC ---
    const isReviving = interactionCode === 2;
    const isSelfHealing = interactionCode === 1;
    const isDeadVisual = !isZenMode && isPlayerDead && !isReviving;

    const isPanelRebooting = interactionCode === 0 && iState === 'REBOOTING';
    const isPanelHealing = interactionCode === 0 && iState === 'HEALING';
    const isPurging = purgeState === 1;
    const isOverdrive = overdriveState > 0 || GameStream.get('OVERDRIVE_ACTIVE') > 0;

    let playerEntity;
    for (const p of registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant === 'PLAYER') {
        playerEntity = p;
        break;
      }
    }
    if (!playerEntity) return;

    const transform = playerEntity.getComponent<TransformData>(ComponentType.Transform);
    const renderTrans = playerEntity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const healthComp = playerEntity.getComponent<HealthData>(ComponentType.Health);
    const isDashInvuln = (healthComp?.invincibilityTime ?? 0) > 0 || dashFlash.current > 0.05;

    let moveSpeed = 0;
    if (transform) {
      containerRef.current.position.set(transform.x, transform.y, 0);

      if (prevPosRef.current.initialized) {
        const mdx = transform.x - prevPosRef.current.x;
        const mdy = transform.y - prevPosRef.current.y;
        const moveDistSq = mdx * mdx + mdy * mdy;
        moveSpeed = dt > 0.0001 ? Math.sqrt(moveDistSq) / dt : 0;

        const tFire = time - lastFireTimeRef.current;
        if (tFire < 0.45) {
          const aimLerp = tFire < 0.08 ? 0.85 : Math.min(1, dt * 22);
          shipHeadingRef.current = lerpAngle(shipHeadingRef.current, targetAimAngle.current, aimLerp);
        } else if (moveDistSq > 0.0004) {
          const moveAngle = Math.atan2(mdy, mdx) - Math.PI / 2;
          shipHeadingRef.current = lerpAngle(shipHeadingRef.current, moveAngle, Math.min(1, dt * 16));
        }

        // Push additional ghosts into ring buffer while moving during active dash i-frames
        if (isDashInvuln) {
          const gdx = transform.x - lastGhostPosRef.current.x;
          const gdy = transform.y - lastGhostPosRef.current.y;
          if (!lastGhostPosRef.current.seeded || gdx * gdx + gdy * gdy > 0.36) {
            const idx = ghostWriteCursorRef.current;
            ghostWriteCursorRef.current = (idx + 1) % DASH_GHOST_COUNT;
            const slot = ghosts[idx];
            slot.active = true;
            slot.x = prevPosRef.current.x;
            slot.y = prevPosRef.current.y;
            slot.rotation = shipHeadingRef.current;
            slot.age = 0;
            slot.maxAge = GHOST_LIFETIME;
            lastGhostPosRef.current.x = transform.x;
            lastGhostPosRef.current.y = transform.y;
            lastGhostPosRef.current.seeded = true;
          }
        }
      } else {
        prevPosRef.current.initialized = true;
      }
      prevPosRef.current.x = transform.x;
      prevPosRef.current.y = transform.y;
    }

    if (renderTrans && reticleRef.current && hullMeshRef.current) {
      const tFire = time - lastFireTimeRef.current;
      shipGroupRef.current.rotation.z = shipHeadingRef.current;

      const shipPulse = isOverdrive
        ? 1.06 + Math.sin(time * 18.0) * 0.06
        : isDashInvuln
          ? 1.08
          : 1.0 + Math.sin(time * 4.5) * 0.025;
      shipGroupRef.current.scale.setScalar(shipPulse);

      // Dynamic twin pulsing additive cyan/emerald afterburner flame cones
      const thrustBoost = Math.min(1.05, moveSpeed * 0.05) + (tFire < 0.14 ? 0.25 : 0) + (isOverdrive ? 0.45 : 0) + (isDashInvuln ? 0.72 : 0);
      const flameLen = (0.88 + thrustBoost * 0.65) * (0.88 + 0.18 * Math.sin(time * 46.0));
      const flameLenR = (0.88 + thrustBoost * 0.65) * (0.88 + 0.18 * Math.cos(time * 52.0));
      if (thrusterLeftRef.current) {
        thrusterLeftRef.current.visible = !isDeadVisual;
        thrusterLeftRef.current.scale.set(1.0 + thrustBoost * 0.16, flameLen, 1);
      }
      if (thrusterRightRef.current) {
        thrusterRightRef.current.visible = !isDeadVisual;
        thrusterRightRef.current.scale.set(1.0 + thrustBoost * 0.16, flameLenR, 1);
      }

      // --- RETICLE ROTATION ---
      if (isPurging) {
        reticleRef.current.rotation.z = -time * 20.0;
      } else if (isOverdrive) {
        reticleRef.current.rotation.z = -time * 11.0;
      } else {
        reticleRef.current.rotation.z =
          isDeadVisual && !isReviving ? Math.PI * 0.25 : -renderTrans.rotation;
      }

      if (snifferRef.current) {
        snifferRef.current.rotation.z = reticleRef.current.rotation.z;
        snifferMaterial.uniforms.uLevel.value = snifferState.capacityLevel;
        snifferMaterial.uniforms.uTime.value = time;
        snifferColor.current.copy(tempColor.current);
        snifferColor.current.getHSL(SCRATCH_HSL);
        snifferColor.current.setHSL((SCRATCH_HSL.h + 0.5) % 1.0, 1.0, 0.62);
        snifferMaterial.uniforms.uColor.value.copy(snifferColor.current);
      }

      if (isZenMode) {
        tempColor.current.setHSL((time * 0.1) % 1, 1, 0.72);
        reticleColor.current.setHSL((time * 0.1 - 0.1 + 1) % 1, 0.95, 0.62);

        if (forkRef.current) {
          (forkRef.current.material as THREE.MeshBasicMaterial).color.copy(reticleColor.current);
          forkRef.current.rotation.z = shipHeadingRef.current;
        }
      } else {
        let target = COL_BASE;
        let reticleTarget: THREE.Color | null = null;

        if (isPurging) {
          tempColor.current.setHSL((time * 2.5) % 1.0, 1.0, 0.58);
          reticleColor.current.copy(tempColor.current);
          target = tempColor.current;
        } else if (isOverdrive) {
          const goldWave = 0.5 + 0.5 * Math.sin(time * 12.0);
          tempColor.current.copy(COL_OVERDRIVE_CYAN).lerp(COL_OVERDRIVE_GOLD, goldWave * 0.45);
          reticleColor.current.copy(COL_OVERDRIVE_GOLD).lerp(COL_OVERDRIVE_CYAN, goldWave * 0.5);
          target = tempColor.current;
        } else if (isReviving) {
          target = COL_REBOOT;
          reticleTarget = COL_REBOOT;
        } else if (isDeadVisual) {
          target = COL_DEAD;
          reticleTarget = COL_DEAD;
        } else if (isSelfHealing) {
          target = COL_HEAL_SELF;
          reticleTarget = COL_HEAL_SELF;
        } else if (isPanelRebooting) {
          target = COL_PANEL_REBOOT;
          reticleTarget = COL_PANEL_REBOOT;
        } else if (isPanelHealing) {
          target = COL_REPAIR_PANEL;
          reticleTarget = COL_RET_HEAL;
        }

        if (!isPurging && !isOverdrive) {
          tempColor.current.lerp(target, 0.25);
          if (reticleTarget) {
            reticleColor.current.lerp(reticleTarget, 0.15);
          } else {
            reticleColor.current.lerp(tempColor.current, 0.25);
          }
        }

        if (isDashInvuln) {
          const dashBlend = Math.max(dashFlash.current, (healthComp?.invincibilityTime ?? 0) > 0 ? 0.85 : 0);
          tempColor.current.lerp(COL_DASH_CYAN, dashBlend);
          reticleColor.current.lerp(COL_DASH_CYAN, dashBlend);
        }

        if (hitFlash.current > 0.01) {
          tempColor.current.lerp(COL_HIT, hitFlash.current);
          reticleColor.current.lerp(COL_HIT, hitFlash.current);
        }

        if (forkRef.current) {
          if (isDeadVisual || hitFlash.current > 0.01 || isOverdrive || isDashInvuln) {
            (forkRef.current.material as THREE.MeshBasicMaterial).color.copy(tempColor.current);
          } else {
            (forkRef.current.material as THREE.MeshBasicMaterial).color.copy(snifferColor.current);
          }
          forkRef.current.rotation.z = shipHeadingRef.current;
        }
      }

      // Apply razor-sharp interceptor colors
      const hullMat = hullMeshRef.current.material as THREE.MeshBasicMaterial;
      hullMat.color.copy(tempColor.current);
      hullMat.wireframe = isDeadVisual;

      if (spineMeshRef.current) {
        spineColor.current.copy(tempColor.current).lerp(COL_WHITE, 0.42);
        (spineMeshRef.current.material as THREE.MeshBasicMaterial).color.copy(spineColor.current);
        spineMeshRef.current.visible = !isDeadVisual;
      }

      if (hullEdgeRef.current) {
        edgeColor.current.copy(isDashInvuln ? COL_DASH_CYAN : tempColor.current).lerp(COL_WHITE, 0.78);
        (hullEdgeRef.current.material as THREE.LineBasicMaterial).color.copy(edgeColor.current);
      }

      // Update forward aiming laser sightline
      if (sightlineRef.current) {
        sightlineRef.current.visible = !isDeadVisual;
        sightlineMaterial.uniforms.uColor.value.copy(isDashInvuln ? COL_DASH_CYAN : tempColor.current);
        sightlineMaterial.uniforms.uOpacity.value = isDashInvuln
          ? 0.46
          : isOverdrive
            ? 0.44
            : tFire < 0.16
              ? 0.40
              : 0.32;
        sightlineMaterial.uniforms.uTime.value = time;
      }

      // Pulsing cyan/emerald afterburner tint
      const thrustShift = 0.5 + 0.5 * Math.sin(time * 18.0);
      if (isOverdrive) {
        thrusterColor.current.copy(COL_OVERDRIVE_GOLD).lerp(COL_OVERDRIVE_CYAN, thrustShift * 0.45);
      } else if (isDashInvuln) {
        thrusterColor.current.copy(COL_DASH_CYAN);
      } else {
        thrusterColor.current.copy(COL_THRUSTER_EMERALD).lerp(COL_DASH_CYAN, 0.35 + 0.55 * thrustShift);
      }
      if (thrusterLeftOuterRef.current) {
        (thrusterLeftOuterRef.current.material as THREE.MeshBasicMaterial).color.copy(thrusterColor.current);
      }
      if (thrusterRightOuterRef.current) {
        (thrusterRightOuterRef.current.material as THREE.MeshBasicMaterial).color.copy(thrusterColor.current);
      }

      (reticleRef.current.material as THREE.MeshBasicMaterial).color.copy(reticleColor.current);

      // --- ELECTRIC OVERDRIVE COUNTER-ROTATING CHEVRON HALO ---
      if (overdriveGroupRef.current) {
        overdriveGroupRef.current.visible = isOverdrive && !isDeadVisual;
        if (isOverdrive && !isDeadVisual) {
          const haloPulse = 1.0 + 0.065 * Math.sin(time * 18.0);
          overdriveGroupRef.current.scale.setScalar(haloPulse);
          if (overdriveInnerRef.current) {
            overdriveInnerRef.current.rotation.z = time * 4.2;
          }
          if (overdriveOuterRef.current) {
            overdriveOuterRef.current.rotation.z = -time * 2.8;
          }
          if (overdriveTrackRef.current) {
            const blend = 0.5 + 0.5 * Math.sin(time * 14.0);
            trackColor.current.copy(COL_OVERDRIVE_CYAN).lerp(COL_OVERDRIVE_GOLD, blend);
            (overdriveTrackRef.current.material as THREE.MeshBasicMaterial).color.copy(trackColor.current);
          }
        }
      }

      const dashScaleBoost = isDashInvuln ? 1.1 : isOverdrive ? 1.06 : 1.0;
      containerRef.current.scale.setScalar(
        renderTrans.scale * SHIP_SCALE_BASE * animScale.current * dashScaleBoost * (isZenMode ? 2.4 : 1.0)
      );
    }
  });

  return (
    <>
      {/* World-space Staggered 6-Ghost Cyan/Emerald Phase Dash Afterimages */}
      {GHOST_INDICES.map((idx) => (
        <group
          key={idx}
          visible={false}
          ref={(el) => {
            ghostGroupRefs.current[idx] = el;
          }}
        >
          <mesh geometry={fighterHullGeo} renderOrder={2}>
            <meshBasicMaterial
              ref={(el) => {
                ghostFillMatRefs.current[idx] = el;
              }}
              color={GHOST_FILL_COLORS[idx]}
              transparent
              opacity={0}
              depthWrite={false}
              toneMapped={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          <lineSegments geometry={fighterEdgeGeo} renderOrder={3}>
            <lineBasicMaterial
              ref={(el) => {
                ghostEdgeMatRefs.current[idx] = el;
              }}
              color={GHOST_EDGE_COLORS[idx]}
              transparent
              opacity={0}
              depthWrite={false}
              toneMapped={false}
              blending={THREE.AdditiveBlending}
            />
          </lineSegments>
        </group>
      ))}

      {/* Main Player Delta Interceptor Container */}
      <group ref={containerRef}>
        {/* Forward-Pointing Long-Prow Needle-Nose Delta Interceptor */}
        <group ref={shipGroupRef}>
          {/* Crisp Subtle Forward Aiming Laser Sightline (y = +1.15 -> +4.20) */}
          <mesh
            ref={sightlineRef}
            geometry={sightlineGeo}
            position={[0, 2.675, -0.01]}
            renderOrder={4}
            material={sightlineMaterial}
          />

          <mesh ref={hullMeshRef} geometry={fighterHullGeo} renderOrder={5}>
            <meshBasicMaterial color={GAME_THEME.turret.base} toneMapped={false} />
          </mesh>
          <mesh ref={spineMeshRef} geometry={fighterSpineGeo} position={[0, 0, 0.01]} renderOrder={6}>
            <meshBasicMaterial color="#D8FFCC" toneMapped={false} />
          </mesh>
          <mesh geometry={cockpitCoreGeo} position={[0, 0, 0.02]} renderOrder={7}>
            <meshBasicMaterial color="#E6FFFF" toneMapped={false} />
          </mesh>
          <lineSegments ref={hullEdgeRef} geometry={fighterEdgeGeo} position={[0, 0, 0.025]} renderOrder={8}>
            <lineBasicMaterial color="#FFFFFF" toneMapped={false} />
          </lineSegments>

          {/* Twin Pulsing Additive Cyan/Emerald Afterburner Flame Cones (y = -0.45 -> -1.18) */}
          <group ref={thrusterLeftRef} position={[-0.20, -0.45, -0.01]}>
            <mesh ref={thrusterLeftOuterRef} geometry={thrusterFlameGeo} renderOrder={4}>
              <meshBasicMaterial
                color="#00FFCC"
                transparent
                opacity={0.92}
                depthWrite={false}
                toneMapped={false}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
            <mesh geometry={thrusterCoreGeo} position={[0, 0, 0.005]} renderOrder={5}>
              <meshBasicMaterial
                color="#E8FFFF"
                transparent
                opacity={0.96}
                depthWrite={false}
                toneMapped={false}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
          </group>
          <group ref={thrusterRightRef} position={[0.20, -0.45, -0.01]}>
            <mesh ref={thrusterRightOuterRef} geometry={thrusterFlameGeo} renderOrder={4}>
              <meshBasicMaterial
                color="#00FFCC"
                transparent
                opacity={0.92}
                depthWrite={false}
                toneMapped={false}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
            <mesh geometry={thrusterCoreGeo} position={[0, 0, 0.005]} renderOrder={5}>
              <meshBasicMaterial
                color="#E8FFFF"
                transparent
                opacity={0.96}
                depthWrite={false}
                toneMapped={false}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
          </group>
        </group>

        {/* Crisp Outer Reticle & Sniffer Sector Arc Indicator */}
        <mesh ref={reticleRef} geometry={reticleGeo} rotation={[0, 0, Math.PI / 12]} renderOrder={3}>
          <meshBasicMaterial color={GAME_THEME.turret.base} transparent opacity={0.58} toneMapped={false} />
        </mesh>
        <mesh ref={snifferRef} geometry={reticleGeo} rotation={[0, 0, Math.PI / 12]} renderOrder={4} material={snifferMaterial} />

        {/* Weapon Aim Chevron */}
        <mesh ref={forkRef} geometry={forkGeo} renderOrder={4}>
          <meshBasicMaterial color={GAME_THEME.turret.base} toneMapped={false} />
        </mesh>

        {/* Electric Overdrive Counter-Rotating Twin Golden-Cyan Chevron Halo */}
        <group ref={overdriveGroupRef} visible={false}>
          <mesh ref={overdriveInnerRef} geometry={overdriveInnerGeo} renderOrder={2}>
            <meshBasicMaterial
              color="#00FFFF"
              transparent
              opacity={0.92}
              depthWrite={false}
              toneMapped={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          <mesh ref={overdriveTrackRef} geometry={overdriveTrackGeo} renderOrder={2}>
            <meshBasicMaterial
              color="#00FFFF"
              transparent
              opacity={0.78}
              depthWrite={false}
              toneMapped={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          <mesh ref={overdriveOuterRef} geometry={overdriveOuterGeo} renderOrder={2}>
            <meshBasicMaterial
              color="#FFD700"
              transparent
              opacity={0.95}
              depthWrite={false}
              toneMapped={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        </group>
      </group>
    </>
  );
};
