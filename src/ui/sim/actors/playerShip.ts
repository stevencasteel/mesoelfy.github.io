import { PALETTE } from '@/engine/config/Palette';
import { GAME_MATH } from '@/engine/config/constants/MathConstants';
import * as THREE from 'three';

/** The ship's look: geometry, shaders, colours and draw order. PlayerActor animates it. */

export const GHOST_COUNT = 10;
export const DASH_GHOST_COUNT = 6;
export const GHOST_LIFETIME = 0.58;
export const OD_GHOST_LIFETIME = 0.42;
export const SHIP_SCALE_BASE = 0.86;
export const HULL_SCALE = 0.84; // keeps the prow inside the halo ring
export const HP_SEGMENTS_MAX = 10;

// Layering (transparent pass, depthTest off): particles 38-39, bullets 40-42.
export const RO_UNDERGLOW = 37;
export const RO_SHIELD = 44;
export const RO_OVERDRIVE_HALO = 45;
export const RO_SIGHTLINE = 86;
export const RO_RETICLE = 87;
export const RO_HALO = 88;
export const RO_THRUSTER = 89;
export const RO_OUTLINE = 90;
export const RO_HULL = 91;
export const RO_FORK = 96;
// The muzzle flash sits UNDER the hull + its dark outline, so no flare ever covers the ship
export const RO_MUZZLE = 85;
export const MUZZLE_FLASH_SECONDS = 0.11;
// Sustained gun-tip glow while the ship keeps firing (sim-paced, so it is visible in stills)
export const MUZZLE_HOLD_SECONDS = 0.55;
export const MUZZLE_HOLD_LEVEL = 0.62;

export const ID_CORE = '#E8FFFF';
export const ID_HALO = '#00F0FF';

export interface Ghost {
  active: boolean;
  x: number;
  y: number;
  rotation: number;
  age: number;
  maxAge: number;
  kind: 0 | 1; // 0 = dash (cyan), 1 = overdrive (ice white-cyan)
}

export const lerpAngle = (current: number, target: number, t: number): number => {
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

export const createForkedChevronGeo = (tipCount: number) => {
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

export const SnifferOverlayShader = {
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
export const SightlineShader = {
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
export const UnderglowShader = {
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
export const HaloRingShader = {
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
export const ShieldShader = {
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

// Aura behind the ship (hollow under the hull): azure in overdrive, purple while repairing a window
export const AuraShader = {
  vertex: LOCAL_POS_VERT,
  fragment: /* glsl */ `
    uniform float uLevel;
    uniform float uTime;
    uniform vec3 uColor;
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
      vec3 col = mix(uColor, mix(uColor, vec3(1.0), 0.6), exp(-r * r * 6.0));
      col = mix(col, vec3(1.0), ripple * 0.5);
      gl_FragColor = vec4(col, a);
    }
  `,
};

// Muzzle flash at the gun tip: white-hot core + long spike along the shot + short cross spike
export const MuzzleFlashShader = {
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

export const fighterHullGeo = createFighterHullGeo();
export const fighterEdgeGeo = new THREE.EdgesGeometry(fighterHullGeo);
export const fighterSpineGeo = createFighterSpineGeo();
export const cockpitCoreGeo = createCockpitCoreGeo();
export const thrusterFlameGeo = createThrusterFlameGeo();
export const thrusterCoreGeo = createThrusterCoreGeo();
export const sightlineGeo = new THREE.PlaneGeometry(0.11, 3.05);
export const reticleGeo = createReticleGeo();
export const overdriveInnerGeo = createOverdriveChevronRingGeo(4, 1.04, 1.14, 0.44, 0.14);
export const overdriveOuterGeo = createOverdriveChevronRingGeo(6, 1.28, 1.38, 0.28, 0.12);
export const overdriveTrackGeo = new THREE.RingGeometry(1.18, 1.22, 48);
export const haloRingGeo = new THREE.RingGeometry(0.9, 1.42, 96, 1);
export const unitDiscGeo = new THREE.CircleGeometry(1, 48);
export const muzzleGeo = new THREE.PlaneGeometry(1, 1);

// --- ACCENT COLOURS (never applied to the hull) ---
export const COL_IDLE_RETICLE = new THREE.Color(ID_HALO);
// Repair is purple everywhere: the ship, the window under it, the light between them
export const COL_REPAIR = new THREE.Color('#D461FF');
export const COL_REPAIR_DEEP = new THREE.Color(PALETTE.PURPLE.PRIMARY);
export const COL_AURA_OVERDRIVE = new THREE.Color(0, 0.62, 1);
export const prismColor = new THREE.Color();
// Beneficial = green family
export const COL_HEAL_SELF = new THREE.Color(PALETTE.OVERCLOCK.GREEN_WHITE);
export const COL_REBOOT = new THREE.Color(PALETTE.GREEN.PRIMARY);
export const COL_DEAD = new THREE.Color(PALETTE.DAMAGE.RED);
export const COL_OVERDRIVE_CYAN = new THREE.Color(ID_HALO);
// Overdrive = the player's own power: blazing ice white-cyan + electric azure (never gold)
export const COL_OVERDRIVE_HOT = new THREE.Color(PALETTE.OVERDRIVE.CORE);
export const COL_OVERDRIVE_DEEP = new THREE.Color(PALETTE.OVERDRIVE.DEEP);
export const COL_THRUST_CYAN = new THREE.Color(ID_HALO);
export const COL_THRUST_WHITE = new THREE.Color(ID_CORE);

// Identity colours
export const COL_HULL = new THREE.Color(ID_CORE);
export const COL_HULL_DEAD = new THREE.Color('#5E8C92');
// i-frame flicker low state: ~40% brightness, still opaque white-cyan family
export const COL_HULL_DIM = new THREE.Color('#5AAAB3');
export const COL_SPINE_DIM = new THREE.Color('#2C8C98');
export const COL_SPINE = new THREE.Color('#7DF9FF');
export const COL_EDGE = new THREE.Color(ID_HALO);
export const COL_WHITE = new THREE.Color('#FFFFFF');

export const GHOST_INDICES = Array.from({ length: GHOST_COUNT }, (_, i) => i);
export const GHOST_DASH_FILL = new THREE.Color(ID_HALO);
export const GHOST_DASH_EDGE = new THREE.Color(ID_CORE);
export const GHOST_OD_FILL = new THREE.Color(PALETTE.OVERDRIVE.GLOW);
export const GHOST_OD_EDGE = new THREE.Color(PALETTE.OVERDRIVE.CORE);
