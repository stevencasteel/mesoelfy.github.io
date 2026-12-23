import { useRef, useMemo, useEffect, useLayoutEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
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
import { GameStream } from '@/engine/state/GameStream';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { ParticleSystem, PARTICLE_SHAPE_SHARD, PARTICLE_SHAPE_EMBER, RING_STYLE_FLASH, RING_STYLE_SHOCK, RING_STYLE_NOVA } from '@/engine/systems/ParticleSystem';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { WorldFX } from '@/engine/graphics/WorldFX';
import * as THREE from 'three';
import {
  GHOST_COUNT,
  DASH_GHOST_COUNT,
  GHOST_LIFETIME,
  OD_GHOST_LIFETIME,
  SHIP_SCALE_BASE,
  HULL_SCALE,
  HP_SEGMENTS_MAX,
  RO_UNDERGLOW,
  RO_SHIELD,
  RO_OVERDRIVE_HALO,
  RO_SIGHTLINE,
  RO_RETICLE,
  RO_HALO,
  RO_THRUSTER,
  RO_OUTLINE,
  RO_HULL,
  RO_FORK,
  RO_MUZZLE,
  MUZZLE_FLASH_SECONDS,
  MUZZLE_HOLD_SECONDS,
  MUZZLE_HOLD_LEVEL,
  ID_CORE,
  ID_HALO,
  type Ghost,
  lerpAngle,
  createForkedChevronGeo,
  SnifferOverlayShader,
  SightlineShader,
  UnderglowShader,
  HaloRingShader,
  ShieldShader,
  AuraShader,
  MuzzleFlashShader,
  fighterHullGeo,
  fighterEdgeGeo,
  fighterSpineGeo,
  cockpitCoreGeo,
  thrusterFlameGeo,
  thrusterCoreGeo,
  sightlineGeo,
  reticleGeo,
  overdriveInnerGeo,
  overdriveOuterGeo,
  overdriveTrackGeo,
  haloRingGeo,
  unitDiscGeo,
  muzzleGeo,
  COL_IDLE_RETICLE,
  COL_REPAIR,
  COL_REPAIR_DEEP,
  COL_AURA_OVERDRIVE,
  prismColor,
  COL_HEAL_SELF,
  COL_REBOOT,
  COL_DEAD,
  COL_OVERDRIVE_CYAN,
  COL_OVERDRIVE_HOT,
  COL_OVERDRIVE_DEEP,
  COL_THRUST_CYAN,
  COL_THRUST_WHITE,
  COL_HULL,
  COL_HULL_DEAD,
  COL_HULL_DIM,
  COL_SPINE_DIM,
  COL_SPINE,
  COL_EDGE,
  COL_WHITE,
  GHOST_INDICES,
  GHOST_DASH_FILL,
  GHOST_DASH_EDGE,
  GHOST_OD_FILL,
  GHOST_OD_EDGE,
} from './playerShip';

/**
 * PLAYER IDENTITY (reserved): white-cyan hull (#E8FFFF) + persistent #00F0FF halo ring,
 * identical in every state. States only ADD accents (reticle tint, aura, shield, ghosts);
 * they never replace the hull hue. A dark under-glow + dark outline keep the ship legible
 * over lit panels / portrait tiles. HP is drawn as segmented pips on the halo ring.
 *
 * Visibility contract: the hull stack is OPAQUE and drawn TOP-MOST (above particles,
 * bullets, beams and every glow); i-frames flicker the hull brightness 100% <-> ~40% and it is
 * never see-through or invisible. Shield / aura / overdrive halo render underneath the hull.
 */

const findPlayer = (registry: ReturnType<typeof useGameContext>['registry']) => {
  for (const p of registry.getByTag(Tag.PLAYER)) {
    if (!p.active) continue;
    const id = p.getComponent<IdentityData>(ComponentType.Identity);
    if (id?.variant === 'PLAYER') return p;
  }
  return undefined;
};

export const PlayerActor = () => {
  const { registry, getSystem, events } = useGameContext();
  const containerRef = useRef<THREE.Group>(null);
  const shipGroupRef = useRef<THREE.Group>(null);
  const outlineMeshRef = useRef<THREE.Mesh>(null);
  const hullMeshRef = useRef<THREE.Mesh>(null);
  const hullEdgeRef = useRef<THREE.LineSegments>(null);
  const wreckEdgeRef = useRef<THREE.LineSegments>(null);
  const spineMeshRef = useRef<THREE.Mesh>(null);
  const cockpitMeshRef = useRef<THREE.Mesh>(null);
  const sightlineRef = useRef<THREE.Mesh>(null);
  const thrusterLeftRef = useRef<THREE.Group>(null);
  const thrusterRightRef = useRef<THREE.Group>(null);
  const thrusterLeftOuterRef = useRef<THREE.Mesh>(null);
  const thrusterRightOuterRef = useRef<THREE.Mesh>(null);
  const reticleRef = useRef<THREE.Mesh>(null);
  const snifferRef = useRef<THREE.Mesh>(null);
  const forkRef = useRef<THREE.Mesh>(null);
  const shieldRef = useRef<THREE.Mesh>(null);
  const auraRef = useRef<THREE.Mesh>(null);
  const muzzleRef = useRef<THREE.Mesh>(null);
  const lastFireSimRef = useRef(-100);
  const auraLevelRef = useRef(0);

  const overdriveGroupRef = useRef<THREE.Group>(null);
  const overdriveInnerRef = useRef<THREE.Mesh>(null);
  const overdriveOuterRef = useRef<THREE.Mesh>(null);
  const overdriveTrackRef = useRef<THREE.Mesh>(null);

  // World-space afterimages: dash blink ghosts (cyan) + overdrive trail ghosts (ice white-cyan)
  const ghostGroupRefs = useRef<(THREE.Group | null)[]>(GHOST_INDICES.map(() => null));
  const ghostFillMatRefs = useRef<(THREE.MeshBasicMaterial | null)[]>(GHOST_INDICES.map(() => null));
  const ghostEdgeMatRefs = useRef<(THREE.LineBasicMaterial | null)[]>(GHOST_INDICES.map(() => null));
  const ghostBufferRef = useRef<Ghost[]>(
    GHOST_INDICES.map(() => ({ active: false, x: 0, y: 0, rotation: 0, age: 0, maxAge: GHOST_LIFETIME, kind: 0 as 0 | 1 }))
  );
  const ghostWriteCursorRef = useRef(0);
  const lastGhostPosRef = useRef({ x: 0, y: 0, seeded: false });
  const odGhostTimerRef = useRef(0);

  const introDone = useStore((s) => s.introDone);
  const isZenMode = useGameStore((state) => state.isZenMode);
  const snifferState = useGameStore((state) => state.sniffer);
  const zenRef = useRef(isZenMode);
  useEffect(() => {
    zenRef.current = isZenMode;
  }, [isZenMode]);

  const healthRef = useRef(100);
  const prevHealthRef = useRef(-1);
  const deathTimeRef = useRef(-100);
  const prevOverdriveRef = useRef(-1);

  const [interactionCode, setInteractionCode] = useState(0);
  useGameStream('PLAYER_INTERACTION_STATE', setInteractionCode);

  const [purgeState, setPurgeState] = useState(0);
  useGameStream('PLAYER_PURGE_ACTIVE', setPurgeState);

  const [overdriveState, setOverdriveState] = useState(0);

  const animScale = useRef(0);
  const reticleColor = useRef(new THREE.Color(ID_HALO));
  const hullColor = useRef(new THREE.Color(ID_CORE));
  const edgeColor = useRef(new THREE.Color(ID_HALO));
  const thrusterColor = useRef(new THREE.Color(ID_HALO));
  const trackColor = useRef(new THREE.Color(ID_HALO));

  const hitFlash = useRef(0.0);
  const dashFlash = useRef(0.0);
  const zenStartTime = useRef(-1);
  const clockTimeRef = useRef(0);
  const lastFireTimeRef = useRef(-100);
  const targetAimAngle = useRef(0);
  const shipHeadingRef = useRef(0);
  const prevPosRef = useRef({ x: 0, y: 0, initialized: false });
  const lastPosRef = useRef({ x: 0, y: 0 });

  const forkGeo = useMemo(() => createForkedChevronGeo(1), []);

  const materials = useMemo(() => {
    const sniffer = new THREE.ShaderMaterial({
      vertexShader: SnifferOverlayShader.vertex,
      fragmentShader: SnifferOverlayShader.fragment,
      uniforms: {
        uLevel: { value: 0 },
        uColor: { value: new THREE.Color(ID_CORE) },
        uTime: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sightline = new THREE.ShaderMaterial({
      vertexShader: SightlineShader.vertex,
      fragmentShader: SightlineShader.fragment,
      uniforms: {
        uColor: { value: new THREE.Color(ID_HALO) },
        uOpacity: { value: 0.5 },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      ...GLOW_BLENDING,
    });
    const underglow = new THREE.ShaderMaterial({
      vertexShader: UnderglowShader.vertex,
      fragmentShader: UnderglowShader.fragment,
      uniforms: { uOpacity: { value: 0.78 } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const halo = new THREE.ShaderMaterial({
      vertexShader: HaloRingShader.vertex,
      fragmentShader: HaloRingShader.fragment,
      uniforms: {
        uHealth: { value: 1 },
        uSegments: { value: HP_SEGMENTS_MAX },
        uTime: { value: 0 },
        uInvuln: { value: 0 },
        uDead: { value: 0 },
        uHit: { value: 0 },
        uCritical: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const shield = new THREE.ShaderMaterial({
      vertexShader: ShieldShader.vertex,
      fragmentShader: ShieldShader.fragment,
      uniforms: { uLevel: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      ...GLOW_BLENDING,
    });
    const aura = new THREE.ShaderMaterial({
      vertexShader: AuraShader.vertex,
      fragmentShader: AuraShader.fragment,
      uniforms: { uLevel: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(PALETTE.PURPLE.PRIMARY) } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      ...GLOW_BLENDING,
    });
    const muzzle = new THREE.ShaderMaterial({
      vertexShader: MuzzleFlashShader.vertex,
      fragmentShader: MuzzleFlashShader.fragment,
      uniforms: { uLevel: { value: 0 }, uColor: { value: new THREE.Color(ID_HALO) } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      ...GLOW_BLENDING,
    });
    return { sniffer, sightline, underglow, halo, shield, aura, muzzle };
  }, []);

  useEffect(() => {
    return () => {
      forkGeo.dispose();
      materials.sniffer.dispose();
      materials.sightline.dispose();
      materials.underglow.dispose();
      materials.halo.dispose();
      materials.shield.dispose();
      materials.aura.dispose();
      materials.muzzle.dispose();
    };
  }, [forkGeo, materials]);

  // --- EVENT-ANCHORED BURSTS (fired synchronously inside the sim tick) ---
  const getParticles = () => getSystem<ParticleSystem>('ParticleSystem');

  const triggerDeathShatter = (x: number, y: number) => {
    const ps = getParticles();
    if (ps) {
      // Hull shards
      for (let i = 0; i < 28; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 4 + Math.random() * 12;
        ps.spawn(x, y, i % 3 === 0 ? ID_HALO : ID_CORE, Math.cos(a) * s, Math.sin(a) * s,
          0.9 + Math.random() * 0.7, 1.6 + Math.random() * 1.2, PARTICLE_SHAPE_SHARD);
      }
      // Hot sparks
      for (let i = 0; i < 72; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 12 + Math.random() * 30;
        const c = i % 4 === 0 ? '#FFFFFF' : i % 4 === 1 ? ID_HALO : i % 4 === 2 ? ID_CORE : PALETTE.DAMAGE.RED;
        ps.spawn(x, y, c, Math.cos(a) * s, Math.sin(a) * s, 0.3 + Math.random() * 0.45, 0.8 + Math.random() * 0.7, 1);
      }
      // Cooling embers
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 2 + Math.random() * 8;
        ps.spawn(x, y, i % 2 ? ID_HALO : '#FFFFFF', Math.cos(a) * s, Math.sin(a) * s,
          0.8 + Math.random() * 0.8, 0.5 + Math.random() * 0.4, PARTICLE_SHAPE_EMBER);
      }
      // Bloom + rings
      for (let i = 0; i < 4; i++) ps.spawn(x, y, '#FFFFFF', 0, 0, 0.32, 6.0, 0);
      ps.spawnRing(x, y, ID_HALO, 9.5, 0.95, 0.07, RING_STYLE_NOVA);
    }
    events.emit(GameEvents.SHOCKWAVE, { x, y, radius: 18, color: ID_HALO, intensity: 1.4 });
    events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.85 });
  };

  /** Overdrive is the one moment every colour is allowed at once: a full colour wheel leaves the ship. */
  const triggerOverdriveNova = (x: number, y: number) => {
    const ps = getParticles();
    if (ps) {
      ps.spawnRing(x, y, '#FFFFFF', 15.0, 0.9, 0.035, RING_STYLE_SHOCK);
      const rays = 48;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        prismColor.setHSL(i / rays, 1, 0.6);
        for (let k = 0; k < 5; k++) {
          const t = (k + 1) / 5;
          const w = 0.55 * t * t;
          ps.spawnRGB(x, y,
            prismColor.r + (1 - prismColor.r) * w, prismColor.g + (1 - prismColor.g) * w, prismColor.b + (1 - prismColor.b) * w,
            Math.cos(a) * 62 * t, Math.sin(a) * 62 * t, 0.5 + 0.35 * t, 1.9 - 0.6 * t, 1);
        }
      }
    }
    events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.4 });
  };

  const triggerHitBurst = (x: number, y: number) => {
    const ps = getParticles();
    if (!ps) return;
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 10 + Math.random() * 16;
      ps.spawn(x, y, i % 3 === 0 ? '#FFFFFF' : PALETTE.DAMAGE.RED, Math.cos(a) * s, Math.sin(a) * s,
        0.14 + Math.random() * 0.18, 0.7 + Math.random() * 0.4, 1);
    }
    ps.spawnRing(x, y, PALETTE.DAMAGE.RED, 2.2, 0.3, 0.1, RING_STYLE_FLASH);
  };

  const currentPlayerPos = () => {
    const p = findPlayer(registry);
    const t = p?.getComponent<TransformData>(ComponentType.Transform);
    if (t) return { x: t.x, y: t.y };
    return lastPosRef.current;
  };

  useGameStream('PLAYER_HEALTH', (v) => {
    const prev = prevHealthRef.current;
    healthRef.current = v;
    prevHealthRef.current = v;
    if (prev > 0 && v <= 0 && !zenRef.current) {
      deathTimeRef.current = clockTimeRef.current;
      const pos = currentPlayerPos();
      triggerDeathShatter(pos.x, pos.y);
    }
  });

  useGameStream('OVERDRIVE_ACTIVE', (v) => {
    setOverdriveState(v);
    const prev = prevOverdriveRef.current;
    prevOverdriveRef.current = v;
    if (prev === 0 && v > 0) {
      const pos = currentPlayerPos();
      triggerOverdriveNova(pos.x, pos.y);
    }
  });

  useEffect(() => {
    const u1 = events.subscribe(GameEvents.PLAYER_HIT, () => {
      hitFlash.current = 1.0;
      const pos = currentPlayerPos();
      triggerHitBurst(pos.x, pos.y);
    });
    const u2 = events.subscribe(GameEvents.PLAYER_FIRED, (p) => {
      lastFireTimeRef.current = clockTimeRef.current;
      // Sim-paced: the flash belongs to the shot's simulation instant
      lastFireSimRef.current = WorldFX.simTime;
      targetAimAngle.current = p.angle - Math.PI / 2;
    });
    const u3 = events.subscribe(GameEvents.PLAYER_DASH, (p) => {
      dashFlash.current = 1.0;
      const dx = p.toX - p.fromX;
      const dy = p.toY - p.fromY;
      const dashRot = Math.hypot(dx, dy) > 0.01 ? Math.atan2(dy, dx) - Math.PI / 2 : shipHeadingRef.current;
      shipHeadingRef.current = dashRot;

      const ghosts = ghostBufferRef.current;
      for (let i = 0; i < DASH_GHOST_COUNT; i++) {
        const frac = i / DASH_GHOST_COUNT;
        const slot = ghosts[i];
        slot.active = true;
        slot.kind = 0;
        slot.x = p.fromX + dx * frac;
        slot.y = p.fromY + dy * frac;
        slot.rotation = dashRot;
        slot.age = (DASH_GHOST_COUNT - 1 - i) * 0.032;
        slot.maxAge = GHOST_LIFETIME;
      }
      ghostWriteCursorRef.current = DASH_GHOST_COUNT % GHOST_COUNT;
      lastGhostPosRef.current.x = p.toX;
      lastGhostPosRef.current.y = p.toY;
      lastGhostPosRef.current.seeded = true;
    });
    return () => {
      u1();
      u2();
      u3();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  useLayoutEffect(() => {
    if (forkRef.current) forkRef.current.geometry = forkGeo;
  }, [forkGeo]);

  const pushGhost = (x: number, y: number, rotation: number, kind: 0 | 1, maxAge: number) => {
    const idx = ghostWriteCursorRef.current;
    ghostWriteCursorRef.current = (idx + 1) % GHOST_COUNT;
    const slot = ghostBufferRef.current[idx];
    slot.active = true;
    slot.kind = kind;
    slot.x = x;
    slot.y = y;
    slot.rotation = rotation;
    slot.age = 0;
    slot.maxAge = maxAge;
  };

  useFrame((state, delta) => {
    if (!containerRef.current || !shipGroupRef.current) return;

    const dt = Math.min(delta, 0.1);
    const time = state.clock.elapsedTime;
    clockTimeRef.current = time;

    // --- WORLD-SPACE AFTERIMAGES ---
    const ghosts = ghostBufferRef.current;
    for (let i = 0; i < GHOST_COUNT; i++) {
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
      const grow = slot.kind === 1 ? 1.0 + progress * 0.35 : 1.06 - progress * 0.14;
      gGroup.scale.setScalar(SHIP_SCALE_BASE * HULL_SCALE * grow);

      const fillMat = ghostFillMatRefs.current[i];
      if (fillMat) {
        fillMat.color.copy(slot.kind === 1 ? GHOST_OD_FILL : GHOST_DASH_FILL);
        fillMat.opacity = (slot.kind === 1 ? 0.42 : 0.5) * fade;
      }
      const edgeMat = ghostEdgeMatRefs.current[i];
      if (edgeMat) {
        edgeMat.color.copy(slot.kind === 1 ? GHOST_OD_EDGE : GHOST_DASH_EDGE);
        edgeMat.opacity = 1.0 * fade;
      }
    }

    // --- STATE CHECKS ---
    const isSysFail = useGameStore.getState().systemIntegrity <= 0;
    const health = healthRef.current;
    const maxHealth = Math.max(1, GameStream.get('PLAYER_MAX_HEALTH'));
    const isPlayerDead = health <= 0;

    if (!isZenMode) zenStartTime.current = -1;
    else if (zenStartTime.current === -1) zenStartTime.current = time;
    const targetScale =
      introDone &&
      (isZenMode ? zenStartTime.current !== -1 && time > zenStartTime.current + 1.5 : !isSysFail)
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

    const isReviving = interactionCode === 2;
    const isSelfHealing = interactionCode === 1;
    const isDeadVisual = !isZenMode && isPlayerDead;

    const isRepairing = interactionCode === 0 && (iState === 'REBOOTING' || iState === 'HEALING');
    const isPurging = purgeState === 1;
    const isOverdrive = !isDeadVisual && (overdriveState > 0 || GameStream.get('OVERDRIVE_ACTIVE') > 0);

    const playerEntity = findPlayer(registry);
    if (!playerEntity) {
      WorldFX.setPlayer(0, 0, false);
      return;
    }

    const transform = playerEntity.getComponent<TransformData>(ComponentType.Transform);
    const renderTrans = playerEntity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const healthComp = playerEntity.getComponent<HealthData>(ComponentType.Health);
    // Contract #1: PLAYER_INVULN = seconds of post-hit / revive invulnerability remaining
    const invulnSeconds = Math.max(GameStream.get('PLAYER_INVULN'), 0);
    const isDashInvuln = dashFlash.current > 0.05 || ((healthComp?.invincibilityTime ?? 0) > 0 && invulnSeconds <= 0);
    const isShielded = !isDeadVisual && invulnSeconds > 0;

    let moveSpeed = 0;
    if (transform) {
      containerRef.current.position.set(transform.x, transform.y, 0);
      // Blooms / flares cap their glow around the living ship (the death shatter is exempt)
      WorldFX.setPlayer(transform.x, transform.y, !isDeadVisual);
      lastPosRef.current.x = transform.x;
      lastPosRef.current.y = transform.y;

      if (prevPosRef.current.initialized) {
        const mdx = transform.x - prevPosRef.current.x;
        const mdy = transform.y - prevPosRef.current.y;
        const moveDistSq = mdx * mdx + mdy * mdy;
        moveSpeed = dt > 0.0001 ? Math.sqrt(moveDistSq) / dt : 0;

        const tFire = time - lastFireTimeRef.current;
        if (isDeadVisual) {
          // Derelict wreck slowly tumbles
          shipHeadingRef.current += dt * 0.6;
        } else if (tFire < 0.45) {
          const aimLerp = tFire < 0.08 ? 0.85 : Math.min(1, dt * 22);
          shipHeadingRef.current = lerpAngle(shipHeadingRef.current, targetAimAngle.current, aimLerp);
        } else if (moveDistSq > 0.0004) {
          const moveAngle = Math.atan2(mdy, mdx) - Math.PI / 2;
          shipHeadingRef.current = lerpAngle(shipHeadingRef.current, moveAngle, Math.min(1, dt * 16));
        }

        // Dash i-frame ghosts while moving
        if (isDashInvuln && !isDeadVisual) {
          const gdx = transform.x - lastGhostPosRef.current.x;
          const gdy = transform.y - lastGhostPosRef.current.y;
          if (!lastGhostPosRef.current.seeded || gdx * gdx + gdy * gdy > 0.36) {
            pushGhost(prevPosRef.current.x, prevPosRef.current.y, shipHeadingRef.current, 0, GHOST_LIFETIME);
            lastGhostPosRef.current.x = transform.x;
            lastGhostPosRef.current.y = transform.y;
            lastGhostPosRef.current.seeded = true;
          }
        }

        // Overdrive afterimage trail (+ expanding echo ghosts while holding still)
        if (isOverdrive) {
          odGhostTimerRef.current -= dt;
          const moving = moveDistSq > 0.0025;
          if (odGhostTimerRef.current <= 0) {
            pushGhost(
              moving ? prevPosRef.current.x : transform.x,
              moving ? prevPosRef.current.y : transform.y,
              shipHeadingRef.current,
              1,
              OD_GHOST_LIFETIME
            );
            odGhostTimerRef.current = moving ? 0.045 : 0.14;
          }
        } else {
          odGhostTimerRef.current = 0;
        }
      } else {
        prevPosRef.current.initialized = true;
      }
      prevPosRef.current.x = transform.x;
      prevPosRef.current.y = transform.y;
    }

    if (!renderTrans || !reticleRef.current || !hullMeshRef.current) return;

    const tFire = time - lastFireTimeRef.current;
    const deadAge = time - deathTimeRef.current;
    shipGroupRef.current.rotation.z = shipHeadingRef.current;

    const shipPulse = isOverdrive
      ? 1.05 + Math.sin(time * 18.0) * 0.05
      : isDashInvuln
        ? 1.08
        : 1.0 + Math.sin(time * 4.5) * 0.02;
    shipGroupRef.current.scale.setScalar(shipPulse * HULL_SCALE);

    // Wreck jitter
    if (isDeadVisual) {
      const j = 0.05;
      shipGroupRef.current.position.set((Math.random() - 0.5) * j, (Math.random() - 0.5) * j, 0);
    } else {
      shipGroupRef.current.position.set(0, 0, 0);
    }

    // --- THRUSTERS ---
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
    const thrustShift = 0.5 + 0.5 * Math.sin(time * 18.0);
    if (isOverdrive) {
      thrusterColor.current.copy(COL_OVERDRIVE_DEEP).lerp(COL_OVERDRIVE_HOT, 0.35 + thrustShift * 0.35);
    } else {
      thrusterColor.current.copy(COL_THRUST_CYAN).lerp(COL_THRUST_WHITE, 0.2 + 0.35 * thrustShift);
    }
    if (thrusterLeftOuterRef.current) {
      (thrusterLeftOuterRef.current.material as THREE.MeshBasicMaterial).color.copy(thrusterColor.current);
    }
    if (thrusterRightOuterRef.current) {
      (thrusterRightOuterRef.current.material as THREE.MeshBasicMaterial).color.copy(thrusterColor.current);
    }

    // --- RETICLE (state accent ring; the hull never changes hue) ---
    if (isPurging) {
      reticleRef.current.rotation.z = -time * 20.0;
    } else if (isOverdrive) {
      reticleRef.current.rotation.z = -time * 11.0;
    } else if (isRepairing) {
      reticleRef.current.rotation.z = -time * 5.0;
    } else if (isDeadVisual) {
      reticleRef.current.rotation.z = time * 0.35;
    } else {
      reticleRef.current.rotation.z = -renderTrans.rotation;
    }

    let reticleTarget: THREE.Color = COL_IDLE_RETICLE;
    let reticleOpacity = 0.18;
    if (isZenMode) {
      reticleColor.current.setHSL((time * 0.1) % 1, 0.95, 0.62);
      reticleOpacity = 0.6;
    } else if (isPurging) {
      reticleColor.current.setHSL((time * 2.5) % 1.0, 1.0, 0.58);
      reticleOpacity = 0.8;
    } else {
      if (isOverdrive) {
        reticleTarget = COL_OVERDRIVE_HOT;
        reticleOpacity = 0.75;
      } else if (isDeadVisual) {
        reticleTarget = isReviving ? COL_REBOOT : COL_DEAD;
        reticleOpacity = isReviving ? 0.85 : 0.35 + 0.35 * (Math.sin(time * 9.0) > 0 ? 1 : 0);
      } else if (isSelfHealing) {
        reticleTarget = COL_HEAL_SELF;
        reticleOpacity = 0.75;
      } else if (isRepairing) {
        reticleTarget = COL_REPAIR;
        reticleOpacity = 0.95;
      }
      reticleColor.current.lerp(reticleTarget, Math.min(1, dt * 10));
    }
    const reticleMat = reticleRef.current.material as THREE.MeshBasicMaterial;
    reticleMat.color.copy(reticleColor.current);
    reticleMat.opacity = reticleOpacity;

    if (snifferRef.current) {
      snifferRef.current.rotation.z = reticleRef.current.rotation.z;
      snifferRef.current.visible = !isDeadVisual;
      materials.sniffer.uniforms.uLevel.value = snifferState.capacityLevel;
      materials.sniffer.uniforms.uTime.value = time;
    }

    if (forkRef.current) {
      forkRef.current.rotation.z = shipHeadingRef.current;
      forkRef.current.visible = !isDeadVisual;
      (forkRef.current.material as THREE.MeshBasicMaterial).color.copy(isOverdrive ? COL_OVERDRIVE_HOT : COL_HULL);
    }

    // --- HULL: fixed white-cyan identity; hit = brief white flash; dead = dim flickering wreck ---
    // i-frames: brightness flicker 100% <-> ~40%. The hull stays OPAQUE (never see-through, never gone).
    const invulnBlink = isShielded ? (Math.sin(time * 30.0) > 0 ? 1.0 : 0.0) : 1.0;
    const hullMat = hullMeshRef.current.material as THREE.MeshBasicMaterial;
    const edgeMat = hullEdgeRef.current?.material as THREE.LineBasicMaterial | undefined;

    if (isDeadVisual) {
      const flicker = (Math.sin(time * 23.0) * Math.sin(time * 7.7 + 1.3) > -0.1 ? 1 : 0.25) * (isReviving ? 1.4 : 1.0);
      const reboot = Math.min(1, GameStream.get('PLAYER_REBOOT') / 100);
      hullColor.current.copy(COL_HULL_DEAD).lerp(COL_HULL, reboot * 0.6).multiplyScalar(0.55 + 0.45 * Math.min(1, flicker));
      hullMat.color.copy(hullColor.current);
      // Dead wreck stays readable: never below ~40% opacity
      hullMat.opacity = 0.42 + 0.3 * reboot;
      hullMat.wireframe = false;
      if (edgeMat) {
        edgeColor.current.copy(COL_EDGE).lerp(COL_HULL_DEAD, 0.35 - reboot * 0.35);
        edgeMat.color.copy(edgeColor.current);
        edgeMat.opacity = Math.min(1, (0.5 + 0.4 * reboot) * flicker);
      }
      if (wreckEdgeRef.current) {
        wreckEdgeRef.current.visible = true;
        const split = 0.06 + 0.04 * Math.sin(time * 13.0);
        wreckEdgeRef.current.position.set(split, -split * 0.6, 0.03);
        (wreckEdgeRef.current.material as THREE.LineBasicMaterial).opacity = 0.55 * flicker * (deadAge < 0.4 ? 1 : 0.8);
      }
    } else {
      hullColor.current.copy(COL_HULL).lerp(COL_HULL_DIM, 1 - invulnBlink).lerp(COL_WHITE, Math.min(1, hitFlash.current * 1.2));
      hullMat.color.copy(hullColor.current);
      hullMat.opacity = 1;
      hullMat.wireframe = false;
      if (edgeMat) {
        edgeColor.current.copy(COL_EDGE).lerp(COL_WHITE, hitFlash.current);
        edgeMat.color.copy(edgeColor.current);
        edgeMat.opacity = 1.0;
      }
      if (wreckEdgeRef.current) wreckEdgeRef.current.visible = false;
    }

    if (outlineMeshRef.current) {
      (outlineMeshRef.current.material as THREE.MeshBasicMaterial).opacity = isDeadVisual ? 0.6 : 1.0;
    }
    if (spineMeshRef.current) {
      spineMeshRef.current.visible = !isDeadVisual;
      const spineMat = spineMeshRef.current.material as THREE.MeshBasicMaterial;
      spineMat.color.copy(COL_SPINE).lerp(COL_SPINE_DIM, 1 - invulnBlink).lerp(COL_WHITE, hitFlash.current);
      spineMat.opacity = 1;
    }
    if (cockpitMeshRef.current) {
      cockpitMeshRef.current.visible = !isDeadVisual;
    }

    // --- SIGHTLINE ---
    if (sightlineRef.current) {
      sightlineRef.current.visible = !isDeadVisual;
      materials.sightline.uniforms.uColor.value.copy(isOverdrive ? COL_OVERDRIVE_HOT : COL_EDGE);
      materials.sightline.uniforms.uOpacity.value = isOverdrive ? 0.62 : tFire < 0.16 ? 0.58 : 0.46;
      materials.sightline.uniforms.uTime.value = time;
    }

    // --- MUZZLE FLASH (gun tip, along the ship heading) ---
    if (muzzleRef.current) {
      const fireAge = WorldFX.simTime - lastFireSimRef.current;
      const flash = fireAge >= 0 && fireAge < MUZZLE_FLASH_SECONDS ? 1 - fireAge / MUZZLE_FLASH_SECONDS : 0;
      // Persistent hot glow at the gun tip while firing (each shot re-arms it), flash on top
      const hold = fireAge >= 0 && fireAge < MUZZLE_HOLD_SECONDS ? MUZZLE_HOLD_LEVEL * (1 - Math.pow(fireAge / MUZZLE_HOLD_SECONDS, 3)) : 0;
      const level = isDeadVisual ? 0 : Math.max(flash, hold * (0.88 + 0.12 * Math.sin(time * 47)));
      muzzleRef.current.visible = level > 0.01;
      if (level > 0.01) {
        const heading = shipHeadingRef.current;
        const tip = 1.3 * shipPulse;
        muzzleRef.current.position.set(-Math.sin(heading) * tip, Math.cos(heading) * tip, 0.2);
        muzzleRef.current.rotation.z = heading;
        const grow = 0.8 + 0.4 * level;
        muzzleRef.current.scale.set(1.35 * grow, 2.3 * grow, 1);
        materials.muzzle.uniforms.uLevel.value = Math.min(1, level * 1.25);
        (materials.muzzle.uniforms.uColor.value as THREE.Color).copy(isOverdrive ? COL_OVERDRIVE_HOT : COL_EDGE);
      }
    }

    // --- HALO + HP PIPS ---
    const segments = Math.max(1, Math.min(HP_SEGMENTS_MAX, Math.round(maxHealth)));
    const hpFrac = THREE.MathUtils.clamp(health / maxHealth, 0, 1);
    const haloU = materials.halo.uniforms;
    haloU.uHealth.value = hpFrac;
    haloU.uSegments.value = segments;
    haloU.uTime.value = time;
    haloU.uInvuln.value = isShielded ? 1 : 0;
    haloU.uDead.value = isDeadVisual ? 1 : 0;
    haloU.uHit.value = hitFlash.current;
    haloU.uCritical.value = !isDeadVisual && hpFrac <= 0.3 ? 1 : 0;

    materials.underglow.uniforms.uOpacity.value = isDeadVisual ? 0.55 : 0.8;

    // --- SHIELD BUBBLE (i-frames) ---
    if (shieldRef.current) {
      shieldRef.current.visible = isShielded;
      materials.shield.uniforms.uLevel.value = isShielded ? Math.min(1, 0.45 + invulnSeconds) * (0.75 + 0.25 * Math.sin(time * 20.0)) : 0;
      materials.shield.uniforms.uTime.value = time;
    }

    // --- OVERDRIVE AURA + COUNTER-ROTATING CHEVRON HALO ---
    if (auraRef.current) {
      const want = isOverdrive || (isRepairing && !isDeadVisual) ? 1 : 0;
      auraLevelRef.current += (want - auraLevelRef.current) * Math.min(1, dt * 12);
      auraRef.current.visible = auraLevelRef.current > 0.02;
      materials.aura.uniforms.uLevel.value = auraLevelRef.current;
      materials.aura.uniforms.uTime.value = time;
      if (want) (materials.aura.uniforms.uColor.value as THREE.Color).copy(isOverdrive ? COL_AURA_OVERDRIVE : COL_REPAIR_DEEP);
    }
    if (overdriveGroupRef.current) {
      overdriveGroupRef.current.visible = isOverdrive;
      if (isOverdrive) {
        const haloPulse = 1.0 + 0.065 * Math.sin(time * 18.0);
        overdriveGroupRef.current.scale.setScalar(haloPulse);
        if (overdriveInnerRef.current) overdriveInnerRef.current.rotation.z = time * 4.2;
        if (overdriveOuterRef.current) overdriveOuterRef.current.rotation.z = -time * 2.8;
        if (overdriveTrackRef.current) {
          const blend = 0.5 + 0.5 * Math.sin(time * 14.0);
          trackColor.current.copy(COL_OVERDRIVE_CYAN).lerp(COL_OVERDRIVE_DEEP, blend);
          (overdriveTrackRef.current.material as THREE.MeshBasicMaterial).color.copy(trackColor.current);
        }
      }
    }

    const dashScaleBoost = isDashInvuln ? 1.1 : isOverdrive ? 1.06 : 1.0;
    containerRef.current.scale.setScalar(
      renderTrans.scale * SHIP_SCALE_BASE * animScale.current * dashScaleBoost * (isZenMode ? 2.4 : 1.0)
    );
    // No run, no ship: the title and portfolio views are not the game
    containerRef.current.visible = isZenMode || GameStream.get('RUN_ACTIVE') === 1;
  });

  return (
    <>
      {/* World-space afterimages (dash = cyan, overdrive = ice white-cyan) */}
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
              color={ID_HALO}
              transparent
              opacity={0}
              depthWrite={false}
              depthTest={false}
              toneMapped={false}
              {...GLOW_BLENDING}
            />
          </mesh>
          <lineSegments geometry={fighterEdgeGeo} renderOrder={3}>
            <lineBasicMaterial
              ref={(el) => {
                ghostEdgeMatRefs.current[idx] = el;
              }}
              color={ID_CORE}
              transparent
              opacity={0}
              depthWrite={false}
              depthTest={false}
              toneMapped={false}
              {...GLOW_BLENDING}
            />
          </lineSegments>
        </group>
      ))}

      <group ref={containerRef}>
        {/* Dark under-glow so the ship pops over lit panels & portraits */}
        <mesh geometry={unitDiscGeo} scale={1.38} position={[0, 0, -0.3]} renderOrder={RO_UNDERGLOW} material={materials.underglow} />

        {/* Overdrive aura bloom */}
        <mesh ref={auraRef} geometry={unitDiscGeo} scale={2.6} position={[0, 0, -0.25]} renderOrder={21} visible={false} material={materials.aura} />

        {/* Persistent #00F0FF halo ring + segmented HP pips */}
        <mesh geometry={haloRingGeo} position={[0, 0, 0.05]} renderOrder={RO_HALO} material={materials.halo} />

        {/* Reticle (state accent) & sniffer sectors */}
        <mesh ref={reticleRef} geometry={reticleGeo} rotation={[0, 0, Math.PI / 12]} renderOrder={RO_RETICLE}>
          <meshBasicMaterial color={ID_HALO} transparent opacity={0.32} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
        <mesh ref={snifferRef} geometry={reticleGeo} rotation={[0, 0, Math.PI / 12]} renderOrder={RO_RETICLE} material={materials.sniffer} />

        <group ref={shipGroupRef}>
          <mesh ref={sightlineRef} geometry={sightlineGeo} position={[0, 2.675, -0.01]} renderOrder={RO_SIGHTLINE} material={materials.sightline} />

          {/* Thrusters */}
          <group ref={thrusterLeftRef} position={[-0.20, -0.45, -0.01]}>
            <mesh ref={thrusterLeftOuterRef} geometry={thrusterFlameGeo} renderOrder={RO_THRUSTER}>
              <meshBasicMaterial color={ID_HALO} transparent opacity={0.92} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
            </mesh>
            <mesh geometry={thrusterCoreGeo} position={[0, 0, 0.005]} renderOrder={RO_THRUSTER}>
              <meshBasicMaterial color={ID_CORE} transparent opacity={0.96} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
            </mesh>
          </group>
          <group ref={thrusterRightRef} position={[0.20, -0.45, -0.01]}>
            <mesh ref={thrusterRightOuterRef} geometry={thrusterFlameGeo} renderOrder={RO_THRUSTER}>
              <meshBasicMaterial color={ID_HALO} transparent opacity={0.92} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
            </mesh>
            <mesh geometry={thrusterCoreGeo} position={[0, 0, 0.005]} renderOrder={RO_THRUSTER}>
              <meshBasicMaterial color={ID_CORE} transparent opacity={0.96} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
            </mesh>
          </group>

          {/* Dark outline silhouette */}
          {/* Crisp dark outline silhouette (opaque) — separates the ship from portraits / panel text */}
          <mesh ref={outlineMeshRef} geometry={fighterHullGeo} scale={1.24} position={[0, -0.05, -0.02]} renderOrder={RO_OUTLINE}>
            <meshBasicMaterial color="#00090C" transparent opacity={1} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
          {/* White-cyan hull (#E8FFFF) — opaque, top-most */}
          <mesh ref={hullMeshRef} geometry={fighterHullGeo} renderOrder={RO_HULL}>
            <meshBasicMaterial color={ID_CORE} transparent opacity={1} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh ref={spineMeshRef} geometry={fighterSpineGeo} position={[0, 0, 0.01]} renderOrder={RO_HULL + 1}>
            <meshBasicMaterial color="#7DF9FF" transparent opacity={1} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh ref={cockpitMeshRef} geometry={cockpitCoreGeo} position={[0, 0, 0.02]} renderOrder={RO_HULL + 2}>
            <meshBasicMaterial color="#007C8C" transparent opacity={1} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
          <lineSegments ref={hullEdgeRef} geometry={fighterEdgeGeo} position={[0, 0, 0.025]} renderOrder={RO_HULL + 3}>
            <lineBasicMaterial color={ID_HALO} transparent opacity={1} depthTest={false} depthWrite={false} toneMapped={false} />
          </lineSegments>
          {/* Corrupted chromatic-split edge echo, only while the ship is a wreck */}
          <lineSegments ref={wreckEdgeRef} geometry={fighterEdgeGeo} visible={false} renderOrder={RO_HULL + 4}>
            <lineBasicMaterial color={PALETTE.DAMAGE.RED} transparent opacity={0.5} depthTest={false} depthWrite={false} toneMapped={false} />
          </lineSegments>
        </group>

        {/* Muzzle flash at the gun tip (above the hull) */}
        <mesh ref={muzzleRef} geometry={muzzleGeo} scale={[0.9, 1.5, 1]} position={[0, 0, 0.2]} renderOrder={RO_MUZZLE} visible={false} material={materials.muzzle} />

        {/* Weapon aim chevron (outside the HP pips) */}
        <mesh ref={forkRef} geometry={forkGeo} scale={1.22} renderOrder={RO_FORK}>
          <meshBasicMaterial color={ID_CORE} transparent opacity={0.9} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>

        {/* i-frame hex shield bubble */}
        <mesh ref={shieldRef} geometry={unitDiscGeo} scale={1.5} position={[0, 0, 0.1]} renderOrder={RO_SHIELD} visible={false} material={materials.shield} />

        {/* Overdrive counter-rotating chevron halo (ice white / azure accent) */}
        <group ref={overdriveGroupRef} visible={false} scale={1.18}>
          <mesh ref={overdriveInnerRef} geometry={overdriveInnerGeo} renderOrder={RO_OVERDRIVE_HALO}>
            <meshBasicMaterial color={ID_HALO} transparent opacity={0.92} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
          </mesh>
          <mesh ref={overdriveTrackRef} geometry={overdriveTrackGeo} renderOrder={RO_OVERDRIVE_HALO}>
            <meshBasicMaterial color={ID_HALO} transparent opacity={0.78} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
          </mesh>
          <mesh ref={overdriveOuterRef} geometry={overdriveOuterGeo} renderOrder={RO_OVERDRIVE_HALO}>
            <meshBasicMaterial color={PALETTE.OVERDRIVE.CORE} transparent opacity={0.95} depthWrite={false} depthTest={false} toneMapped={false} {...GLOW_BLENDING} />
          </mesh>
        </group>
      </group>
    </>
  );
};
