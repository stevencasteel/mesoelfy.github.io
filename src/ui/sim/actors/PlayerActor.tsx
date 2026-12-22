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
import { GAME_MATH } from '@/engine/config/constants/MathConstants';
import { GameStream } from '@/engine/state/GameStream';
import { useGameStream } from '@/ui/hooks/useGameStream';
import {
  ParticleSystem,
  PARTICLE_SHAPE_SHARD,
  PARTICLE_SHAPE_EMBER,
  RING_STYLE_FLASH,
  RING_STYLE_SHOCK,
  RING_STYLE_NOVA,
} from '@/engine/systems/ParticleSystem';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { WorldFX } from '@/engine/graphics/WorldFX';
import * as THREE from 'three';

/**
 * PLAYER IDENTITY (reserved): white-cyan hull (#E8FFFF) + persistent #00F0FF halo ring,
 * identical in every state. States only ADD accents (reticle tint, aura, shield, ghosts);
 * they never replace the hull hue. A dark under-glow + dark outline keep the ship legible
 * over lit panels / portrait tiles. HP is drawn as segmented pips on the halo ring.
 *
 * Round 2 visibility contract: the hull stack is OPAQUE and drawn TOP-MOST (above particles,
 * bullets, beams and every glow); i-frames flicker the hull brightness 100% <-> ~40% and it is
 * never see-through or invisible. Shield / aura / overdrive halo render underneath the hull.
 */
const GHOST_COUNT = 10;
const DASH_GHOST_COUNT = 6;
const GHOST_LIFETIME = 0.58;
const OD_GHOST_LIFETIME = 0.42;
const SHIP_SCALE_BASE = 0.86;
const HULL_SCALE = 0.84; // keeps the prow inside the halo ring
const HP_SEGMENTS_MAX = 10;

// Layering (transparent pass, depthTest off): particles 38-39, bullets 40-42.
const RO_UNDERGLOW = 37;
const RO_SHIELD = 44;
const RO_OVERDRIVE_HALO = 45;
const RO_SIGHTLINE = 86;
const RO_RETICLE = 87;
const RO_HALO = 88;
const RO_THRUSTER = 89;
const RO_OUTLINE = 90;
const RO_HULL = 91;
const RO_FORK = 96;
// Round 4: the muzzle flash sits UNDER the hull + its dark outline, so no flare ever covers the ship
const RO_MUZZLE = 85;
const MUZZLE_FLASH_SECONDS = 0.11;
// Sustained gun-tip glow while the ship keeps firing (sim-paced, so it is visible in stills)
const MUZZLE_HOLD_SECONDS = 0.55;
const MUZZLE_HOLD_LEVEL = 0.62;

const ID_CORE = '#E8FFFF';
const ID_HALO = '#00F0FF';

interface Ghost {
  active: boolean;
  x: number;
  y: number;
  rotation: number;
  age: number;
  maxAge: number;
  kind: 0 | 1; // 0 = dash (cyan), 1 = overdrive (ice white-cyan)
}

const lerpAngle = (current: number, target: number, t: number): number => {
  const diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return current + diff * t;
};

// Asymmetric long-prow needle-nose delta interceptor pointing along +Y
const createFighterHullGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.12);
  shape.lineTo(0.13, 0.44);
  shape.lineTo(0.24, 0.16);
  shape.lineTo(0.78, -0.58);
  shape.lineTo(0.62, -0.68);
  shape.lineTo(0.32, -0.40);
  shape.lineTo(0.27, -0.52);
  shape.lineTo(0.13, -0.45);
  shape.lineTo(0, -0.28);
  shape.lineTo(-0.13, -0.45);
  shape.lineTo(-0.27, -0.52);
  shape.lineTo(-0.32, -0.40);
  shape.lineTo(-0.62, -0.68);
  shape.lineTo(-0.78, -0.58);
  shape.lineTo(-0.24, 0.16);
  shape.lineTo(-0.13, 0.44);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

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

const createThrusterCoreGeo = () => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.01);
  shape.lineTo(0.055, -0.07);
  shape.lineTo(0, -0.46);
  shape.lineTo(-0.055, -0.07);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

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

const LOCAL_POS_VERT = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SnifferOverlayShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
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
      gl_FragColor = vec4(uColor * pulse, 0.85);
    }
  `,
};

// Forward aiming sightline (cyan, never the hull hue of anything hostile)
const SightlineShader = {
  vertex: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragment: /* glsl */ `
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
      vec3 beamColor = mix(uColor, vec3(0.91, 1.0, 1.0), filament * 0.8);
      float alpha = (filament * 0.95 + sheath * 0.30) * entry * tipFade * shimmer * uOpacity;
      if (alpha < 0.005) discard;
      gl_FragColor = vec4(beamColor, alpha);
    }
  `,
};

// Dark under-glow disc: separates the white-cyan ship from lit panels / portraits
const UnderglowShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uOpacity;
    varying vec2 vPos;
    void main() {
      float r = length(vPos);
      float a = (1.0 - smoothstep(0.35, 1.0, r)) * uOpacity;
      if (a < 0.01) discard;
      gl_FragColor = vec4(0.0, 0.02, 0.03, a);
    }
  `,
};

/**
 * Persistent #00F0FF halo line + segmented HP pips + soft halo glow.
 * Pips fill clockwise from 12 o'clock. Critical HP blinks the lit pips; i-frames sweep
 * a white shimmer around the ring; death empties it and leaves a flickering red halo.
 */
const HaloRingShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uHealth;
    uniform float uSegments;
    uniform float uTime;
    uniform float uInvuln;
    uniform float uDead;
    uniform float uHit;
    uniform float uCritical;
    varying vec2 vPos;
    void main() {
      float r = length(vPos);
      float ang = atan(vPos.x, vPos.y);
      if (ang < 0.0) ang += 6.2831853;
      float segF = ang / 6.2831853 * uSegments;
      float segIdx = floor(segF);
      float segFrac = fract(segF);
      float gap = smoothstep(0.03, 0.09, segFrac) * (1.0 - smoothstep(0.91, 0.97, segFrac));
      float fill = clamp(uHealth * uSegments - segIdx, 0.0, 1.0);
      float lit = step(segFrac, fill) * (1.0 - uDead);

      float band = smoothstep(1.075, 1.095, r) * (1.0 - smoothstep(1.19, 1.21, r));
      float halo = 1.0 - smoothstep(0.012, 0.03, abs(r - 1.0));
      float glow = exp(-pow((r - 1.1) / 0.16, 2.0));

      vec3 cyan = vec3(0.0, 0.94, 1.0);
      vec3 coreCol = vec3(0.91, 1.0, 1.0);
      vec3 red = vec3(1.0, 0.23, 0.19);

      float blink = uCritical * step(0.5, fract(uTime * 3.5));
      vec3 litCol = mix(mix(cyan, coreCol, 0.35), red, blink);
      vec3 emptyCol = mix(vec3(0.02, 0.30, 0.36), vec3(0.78, 0.12, 0.08), uDead);
      vec3 segCol = mix(emptyCol, litCol, lit);
      float segA = band * gap * mix(mix(0.5, 0.7, uDead), 1.0, lit);

      float deadFlicker = 0.35 + 0.65 * step(0.45, fract(uTime * 7.3 + sin(uTime * 3.1) * 0.5));
      vec3 haloCol = mix(cyan, red, uDead);
      float haloA = halo * mix(0.95, 0.75 * deadFlicker, uDead);

      float sweep = pow(0.5 + 0.5 * cos(ang * 2.0 - uTime * 14.0), 10.0) * uInvuln;

      vec3 col = segCol * segA + haloCol * haloA + cyan * glow * 0.28 * (1.0 - uDead);
      float alpha = clamp(segA + haloA + glow * 0.28 * (1.0 - uDead), 0.0, 1.0);
      col += coreCol * sweep * (band + halo);
      alpha = clamp(alpha + sweep * (band + halo), 0.0, 1.0);
      col = mix(col, vec3(1.0) * alpha, uHit * 0.8);
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(col / max(alpha, 0.001), alpha);
    }
  `,
};

// Hex shield bubble shimmer while post-hit / revive i-frames are active
const ShieldShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uLevel;
    uniform float uTime;
    varying vec2 vPos;
    float hexDist(vec2 p) {
      p = abs(p);
      return max(dot(p, vec2(0.5, 0.8660254)), p.x);
    }
    void main() {
      vec2 uv = vPos * 4.5;
      vec2 rr = vec2(1.0, 1.7320508);
      vec2 h = rr * 0.5;
      vec2 a = mod(uv, rr) - h;
      vec2 b = mod(uv - h, rr) - h;
      vec2 gv = dot(a, a) < dot(b, b) ? a : b;
      float hexEdge = smoothstep(0.40, 0.48, hexDist(gv));
      float r = length(vPos);
      float rim = smoothstep(0.82, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r));
      float inside = 1.0 - smoothstep(0.95, 1.0, r);
      float wave = 0.5 + 0.5 * sin(r * 14.0 - uTime * 10.0);
      float a2 = (rim * 0.9 + hexEdge * inside * smoothstep(0.45, 0.9, r) * 0.3 * wave + inside * 0.04) * uLevel;
      if (a2 < 0.01) discard;
      gl_FragColor = vec4(mix(vec3(0.0, 0.94, 1.0), vec3(0.91, 1.0, 1.0), rim), a2);
    }
  `,
};

// Overdrive aura: pulsing radial azure bloom behind the ship (hollow under the hull)
const AuraShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uLevel;
    uniform float uTime;
    varying vec2 vPos;
    void main() {
      float r = length(vPos);
      float pulse = 0.8 + 0.2 * sin(uTime * 9.0);
      // (soft, saturated azure: a white bloom behind the white-cyan hull swallowed its silhouette)
      float bloom = exp(-r * r * 2.6) * 0.42 * pulse * smoothstep(0.18, 0.5, r);
      float ringR = fract(uTime * 1.6);
      float ripple = (1.0 - smoothstep(0.0, 0.06, abs(r - ringR))) * (1.0 - ringR) * 0.7;
      float ang = atan(vPos.y, vPos.x);
      float rays = pow(abs(cos(ang * 5.0 + uTime * 2.5)), 18.0) * (1.0 - smoothstep(0.2, 1.0, r)) * 0.45;
      float a = clamp(bloom + ripple + rays, 0.0, 1.0) * uLevel * (1.0 - smoothstep(0.92, 1.0, r));
      if (a < 0.01) discard;
      // Overdrive = the player's own power: electric azure -> ice cyan (never gold)
      vec3 azure = vec3(0.0, 0.62, 1.0);
      vec3 col = mix(azure, vec3(0.55, 0.95, 1.0), exp(-r * r * 6.0));
      col = mix(col, vec3(0.85, 1.0, 1.0), ripple * 0.6);
      gl_FragColor = vec4(col, a);
    }
  `,
};

// Muzzle flash at the gun tip: white-hot core + long spike along the shot + short cross spike
const MuzzleFlashShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uLevel;
    uniform vec3 uColor;
    varying vec2 vPos;
    void main() {
      vec2 d = vPos * 2.0;
      float ax = abs(d.x);
      float ay = abs(d.y);
      float r2 = dot(d, d);
      float core = exp(-r2 * 4.0);
      float bloom = exp(-r2 * 1.6) * 0.45;
      float spikeLong = exp(-ax * ax * 34.0) * pow(max(0.0, 1.0 - ay), 1.8);
      float spikeShort = exp(-ay * ay * 46.0) * pow(max(0.0, 1.0 - ax * 1.6), 1.8);
      float a = clamp(core * 1.5 + bloom + spikeLong + spikeShort * 0.8, 0.0, 1.0) * uLevel;
      if (a < 0.01) discard;
      gl_FragColor = vec4(mix(uColor, vec3(1.0), clamp(core * 1.6 + (spikeLong + spikeShort) * 0.35, 0.0, 1.0)), a);
    }
  `,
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
const haloRingGeo = new THREE.RingGeometry(0.9, 1.42, 96, 1);
const unitDiscGeo = new THREE.CircleGeometry(1, 48);
const muzzleGeo = new THREE.PlaneGeometry(1, 1);

// --- ACCENT COLOURS (never applied to the hull) ---
const COL_IDLE_RETICLE = new THREE.Color(ID_HALO);
const COL_REPAIR_PANEL = new THREE.Color(PALETTE.GREEN.PRIMARY);
// Round 4 colour grammar: beneficial = green family (no gold / amber on the ship)
const COL_HEAL_SELF = new THREE.Color(PALETTE.OVERCLOCK.GREEN_WHITE);
const COL_REBOOT = new THREE.Color(PALETTE.GREEN.PRIMARY);
const COL_PANEL_REBOOT = new THREE.Color(PALETTE.GREEN.GLOW);
const COL_DEAD = new THREE.Color(PALETTE.DAMAGE.RED);
const COL_OVERDRIVE_CYAN = new THREE.Color(ID_HALO);
// Overdrive = the player's own power: blazing ice white-cyan + electric azure (never gold)
const COL_OVERDRIVE_HOT = new THREE.Color(PALETTE.OVERDRIVE.CORE);
const COL_OVERDRIVE_DEEP = new THREE.Color(PALETTE.OVERDRIVE.DEEP);
const COL_THRUST_CYAN = new THREE.Color(ID_HALO);
const COL_THRUST_WHITE = new THREE.Color(ID_CORE);

// Identity colours
const COL_HULL = new THREE.Color(ID_CORE);
const COL_HULL_DEAD = new THREE.Color('#5E8C92');
// i-frame flicker low state: ~40% brightness, still opaque white-cyan family
const COL_HULL_DIM = new THREE.Color('#5AAAB3');
const COL_SPINE_DIM = new THREE.Color('#2C8C98');
const COL_SPINE = new THREE.Color('#7DF9FF');
const COL_EDGE = new THREE.Color(ID_HALO);
const COL_WHITE = new THREE.Color('#FFFFFF');

const GHOST_INDICES = Array.from({ length: GHOST_COUNT }, (_, i) => i);
const GHOST_DASH_FILL = new THREE.Color(ID_HALO);
const GHOST_DASH_EDGE = new THREE.Color(ID_CORE);
const GHOST_OD_FILL = new THREE.Color(PALETTE.OVERDRIVE.GLOW);
const GHOST_OD_EDGE = new THREE.Color(PALETTE.OVERDRIVE.CORE);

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
  const odPulseTimerRef = useRef(0);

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
      uniforms: { uLevel: { value: 0 }, uTime: { value: 0 } },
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
      ps.spawnRing(x, y, '#FFFFFF', 3.2, 0.28, 0.12, RING_STYLE_FLASH);
      ps.spawnRing(x, y, ID_HALO, 9.5, 0.95, 0.07, RING_STYLE_NOVA);
      ps.spawnRing(x, y, PALETTE.DAMAGE.RED, 6.0, 0.75, 0.09, RING_STYLE_SHOCK, 0.1);
    }
    events.emit(GameEvents.SHOCKWAVE, { x, y, radius: 18, color: ID_HALO, intensity: 1.4 });
    events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.85 });
  };

  const triggerOverdriveNova = (x: number, y: number) => {
    const ps = getParticles();
    if (ps) {
      ps.spawnRing(x, y, PALETTE.OVERDRIVE.CORE, 4.0, 0.35, 0.14, RING_STYLE_FLASH);
      ps.spawnRing(x, y, PALETTE.OVERDRIVE.DEEP, 17.0, 1.6, 0.05, RING_STYLE_NOVA);
      ps.spawnRing(x, y, ID_HALO, 12.0, 1.45, 0.06, RING_STYLE_NOVA, 0.14);
      ps.spawnRing(x, y, '#FFFFFF', 7.5, 1.1, 0.08, RING_STYLE_SHOCK, 0.3);
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2 + Math.random() * 0.06;
        const s = 18 + Math.random() * 30;
        const c = i % 3 === 0 ? '#FFFFFF' : i % 3 === 1 ? PALETTE.OVERDRIVE.DEEP : ID_HALO;
        ps.spawn(x, y, c, Math.cos(a) * s, Math.sin(a) * s, 0.45 + Math.random() * 0.5, 0.9 + Math.random() * 0.8, 1);
      }
      for (let i = 0; i < 36; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 3 + Math.random() * 9;
        ps.spawn(x, y, i % 2 ? PALETTE.OVERDRIVE.GLOW : PALETTE.OVERDRIVE.CORE, Math.cos(a) * s, Math.sin(a) * s,
          0.9 + Math.random() * 0.9, 0.5 + Math.random() * 0.4, PARTICLE_SHAPE_EMBER);
      }
    }
    events.emit(GameEvents.SHOCKWAVE, { x, y, radius: 24, color: PALETTE.OVERDRIVE.GLOW, intensity: 1.6 });
    events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.55 });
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

    const isPanelRebooting = interactionCode === 0 && iState === 'REBOOTING';
    const isPanelHealing = interactionCode === 0 && iState === 'HEALING';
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
          odPulseTimerRef.current -= dt;
          if (odPulseTimerRef.current <= 0) {
            odPulseTimerRef.current = 0.5;
            getParticles()?.spawnRing(transform.x, transform.y, PALETTE.OVERDRIVE.GLOW, 3.4, 0.5, 0.08, RING_STYLE_FLASH);
          }
        } else {
          odGhostTimerRef.current = 0;
          odPulseTimerRef.current = 0;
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
      } else if (isPanelRebooting) {
        reticleTarget = COL_PANEL_REBOOT;
        reticleOpacity = 0.75;
      } else if (isPanelHealing) {
        reticleTarget = COL_REPAIR_PANEL;
        reticleOpacity = 0.75;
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
      auraRef.current.visible = isOverdrive;
      materials.aura.uniforms.uLevel.value = isOverdrive ? 1 : 0;
      materials.aura.uniforms.uTime.value = time;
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
