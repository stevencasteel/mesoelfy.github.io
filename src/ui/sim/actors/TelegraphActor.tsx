import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { writeHexRGB } from '@/engine/graphics/ColorUtils';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { PALETTE } from '@/engine/config/Palette';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_EDGE_CHEVRONS = 24;
const MAX_LANES = 16;

// Spawn-warning edge chevrons: a portal within this fraction of the screen (per axis, measured
// from the edge) also gets an inward-pointing chevron pinned to that screen border
const EDGE_ZONE = 0.15;
const CHEVRON_SIZE = 1.7;
// Keep border chevrons clear of the top HUD bar / footer strip (world units)
const EDGE_INSET_X = 1.05;
const EDGE_INSET_TOP = 2.75;
const EDGE_INSET_BOTTOM = 1.35;
// Hijack-drain tethers end in a socket glyph drawn past the panel anchor (world units)
const SOCKET_EXT = 0.55;

const TELEGRAPH_Z = 0.35;
// Behind every opaque enemy body (z ~ 0) and its dark outline shell (pushed back ~6 units)
const BEAM_Z = -8;

// Lethal beam corridor half-width used by the AI hit tests (~0.7..0.85). Locked
// telegraph rails are drawn on this edge so the player reads the real hazard lane.
const LETHAL_HALF_WIDTH = 0.8;

const INSTANCED_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aMeta;
  attribute float aClear;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;
  varying float vClear;

  void main() {
    vUv = uv;
    vColor = aColor;
    vMeta = aMeta;
    vClear = aClear;
    vSeed = fract(instanceMatrix[3].x * 0.1371 + instanceMatrix[3].y * 0.7193);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

/**
 * Beam contract (#2) + COLOR GRAMMAR. The renderer owns the warning language and IGNORES the
 * colour the logic passes, so every hostile laser reads the same way:
 *  0 'locking' -> DANGER LANE: the exact strip that will be lethal is filled with a pulsing,
 *                 translucent red-orange band (sliding hazard stripes), its edges + centre aim
 *                 line DASHED in warning yellow (#FFE45C), and the emitter glows as it charges
 *  1 'locked'  -> same lane, brighter + denser fill, SOLID bright yellow-white (#FFF3A6) edges
 *                 and centre line that flicker fast: "this fires NOW"
 *  2 'firing'  -> lethal: NARROW white core + saturated red-orange (#FF5A1F) body and a falloff
 *                 glow that thins out with distance (never a flat white slab over the panels)
 * Beams start at vClear world units from the emitter, so a boss firing through its own body keeps
 * its silhouette. Output is premultiplied for MAX blending: crossing beams keep their hue instead
 * of summing to white.
 * vMeta = (opacity, phase, length, quadWidthWorld)
 */
const BEAM_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;
  varying float vClear;

  const vec3 WARN_DASH = vec3(1.0, 0.894, 0.361);   // #FFE45C
  const vec3 WARN_SOLID = vec3(1.0, 0.953, 0.651);  // #FFF3A6
  const vec3 LETHAL = vec3(1.0, 0.353, 0.122);      // #FF5A1F
  const vec3 LETHAL_HOT = vec3(1.0, 0.72, 0.36);
  const float LANE = ${LETHAL_HALF_WIDTH.toFixed(2)};

  void main() {
    float opacity = vMeta.x;
    float phase = vMeta.y;
    float len = max(1.0, vMeta.z);
    float halfW = max(0.01, vMeta.w * 0.5);
    float d = abs(vUv.y - 0.5) * 2.0 * halfW;   // world-unit distance from beam axis
    float along = vUv.x * len;                   // world-unit distance from emitter

    // Emerge from the emitter rim (boss clearance) and fade at the far end so beams never hard-clip
    float start = max(0.0, vClear);
    float ends = smoothstep(start, start + 0.6, along) * (1.0 - smoothstep(len - 2.0, len, along));

    vec3 pre;
    float a;
    if (phase < 1.5) {
      float locked = step(0.5, phase);
      float pulse = 0.5 + 0.5 * sin(uTime * mix(11.0, 27.0, locked) + vSeed * 6.0);
      float inLane = 1.0 - smoothstep(LANE - 0.06, LANE, d);
      // diagonal hazard stripes sliding away from the emitter along the lethal strip
      float stripe = step(0.5, fract((along + d) * 0.45 - uTime * 1.7));
      float fill = inLane * mix(0.24 + 0.14 * pulse, 0.36 + 0.1 * pulse, locked) * (0.58 + 0.42 * stripe);
      // lane edges on the lethal width: dashed (locking) -> solid + fast flicker (locked)
      float edgeD = abs(d - LANE);
      float edge = 1.0 - smoothstep(mix(0.03, 0.036, locked), mix(0.062, 0.078, locked), edgeD);
      float dash = mix(step(0.42, fract(along * 0.8 - uTime * 3.0)), 1.0, locked);
      float flick = mix(0.62 + 0.38 * pulse, 0.8 + 0.2 * step(0.5, fract(uTime * 17.0 + vSeed * 3.0)), locked);
      // centre aim line
      float cl = 1.0 - smoothstep(mix(0.02, 0.035, locked), mix(0.045, 0.07, locked), d);
      float cdash = mix(step(0.5, fract(along * 0.8 - uTime * 3.0 + 0.5)), 1.0, locked);
      // soft halo hugging the outside of the lane so it reads over bright panels
      float halo = exp(-pow(max(0.0, d - LANE) / 0.2, 2.0)) * (1.0 - inLane) * mix(0.18, 0.3, locked);
      // charging emitter glow at the root of the lane
      float em = exp(-pow((along - start - 0.4) / mix(0.7, 0.95, locked), 2.0)) * (1.0 - smoothstep(0.0, LANE * 1.15, d));
      float emA = em * mix(0.5, 0.85, locked) * (0.7 + 0.3 * pulse);
      float lineA = edge * dash * flick + cl * cdash * mix(0.7, 0.95, locked);
      vec3 lineCol = mix(WARN_DASH, WARN_SOLID, locked);
      vec3 laneCol = mix(LETHAL, LETHAL_HOT, 0.25);
      pre = laneCol * (fill + halo) + lineCol * lineA + mix(LETHAL_HOT, vec3(1.0), 0.45) * emA;
      a = fill + halo + lineA + emA;
    } else {
      // FIRING: narrow white core, saturated red-orange body, distance-thinned falloff glow
      float w = max(0.3, min(halfW / 1.2, 1.1));
      float core = 1.0 - smoothstep(w * 0.10, w * 0.19, d);
      float body = 1.0 - smoothstep(w * 0.52, w * 0.80, d);
      float far = smoothstep(4.0, 26.0, along - start);
      float glow = exp(-pow(d / (w * 1.05), 2.0) * 2.2) * mix(0.5, 0.16, far);
      float ripple = 0.84 + 0.16 * sin(along * 2.4 - uTime * 42.0);
      float surge = 0.93 + 0.07 * sin(uTime * 61.0 + vSeed * 9.0);
      float muzzle = exp(-pow((along - start - 0.35) / 0.55, 2.0)) * (1.0 - smoothstep(0.0, w * 1.1, d));
      vec3 col = mix(LETHAL, LETHAL_HOT, (1.0 - smoothstep(w * 0.18, w * 0.5, d)) * 0.7);
      col = mix(col, vec3(1.0), clamp(core + muzzle * 0.6, 0.0, 1.0));
      a = clamp(core + body * mix(0.9, 0.72, far) * ripple + glow + muzzle * 0.6, 0.0, 1.0) * surge;
      pre = col * a;
    }
    float k = ends * opacity;
    float alpha = clamp(a, 0.0, 1.0) * k;
    if (alpha < 0.01) discard;
    // premultiplied (MAX blending)
    vec3 premul = pre * k * (clamp(a, 0.0, 1.0) / max(a, 1e-3));
    gl_FragColor = vec4(min(premul, vec3(alpha)), alpha);
  }
`;

/**
 * Tethers are NON-lethal links and must never look like warnings (dashes = warnings):
 * a faint CONTINUOUS spine carrying a chain of small diamond "data packets" with an arrowhead
 * every third link, all flowing from (x1,y1) towards (x2,y2). No glow halo, so they can never be
 * mistaken for a beam. Hijack drains (vMeta.y = 1) end in a socket glyph at the panel anchor
 * that the packets plug into.
 * vMeta = (opacity, style, linkLength, quadWidthWorld)
 */
const TETHER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    float opacity = vMeta.x;
    float style = vMeta.y;
    float len = max(0.3, vMeta.z);
    float ext = style > 0.5 ? ${SOCKET_EXT.toFixed(2)} : 0.0;
    float halfW = max(0.01, vMeta.w * 0.5);
    float y = (vUv.y - 0.5) * 2.0 * halfW;
    float ay = abs(y);
    float along = vUv.x * (len + ext);

    float onLink = 1.0 - step(len, along);
    float spine = (1.0 - smoothstep(0.012, 0.03, ay)) * 0.42 * onLink;

    // hijack drains carry chunkier packets (the amber chain must read at a glance)
    float sz = style > 0.5 ? 1.3 : 1.0;
    float period = 0.62 * sz;
    float cellPos = (along - uTime * 3.6) / period - vSeed;
    float cell = floor(cellPos);
    float ux = (fract(cellPos) - 0.5) * period / sz;     // bead-space units within the cell
    float by = ay / sz;
    float isArrow = step(mod(cell, 3.0), 0.5);
    // diamond bead
    float dd = abs(ux) / 0.12 + by / 0.085;
    float diamond = 1.0 - smoothstep(0.72, 1.0, dd);
    // arrowhead chevron pointing along the flow (towards the target)
    float arm = abs((0.13 - ux) - by * 1.35) * 0.6;
    float chevron = (1.0 - smoothstep(0.016, 0.036, arm)) * step(by, 0.15) * step(-0.08, ux) * step(ux, 0.14);
    float bead = mix(diamond, chevron, isArrow);
    float linkFade = smoothstep(0.0, 0.45, along) * (1.0 - smoothstep(len - 0.35, len, along));
    float packets = bead * linkFade * onLink;
    float hot = (1.0 - smoothstep(0.0, 0.45, dd)) * (1.0 - isArrow) * linkFade * onLink;

    float socket = 0.0;
    if (style > 0.5) {
      // Socket glyph at the drained panel: ring + square plug + a ring collapsing into it
      vec2 q = vec2(along - len, y);
      float r = length(q);
      float ring = 1.0 - smoothstep(0.025, 0.05, abs(r - 0.3));
      float plug = 1.0 - smoothstep(0.075, 0.1, max(abs(q.x), abs(q.y)));
      float absorb = fract(uTime * 1.6 + vSeed);
      float pull = (1.0 - smoothstep(0.0, 0.035, abs(r - mix(0.52, 0.14, absorb)))) * (1.0 - absorb);
      socket = ring * 0.95 + plug * 0.9 + pull * 0.6;
    }

    float alpha = clamp(spine * linkFade + packets * 0.95 + socket, 0.0, 1.0) * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0), clamp(hot * 0.6 + socket * 0.25, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Telegraph rings by meaning (vMeta.z = style). Output is premultiplied ("over" blending) so
 * warnings can carry a dark contrast backing on bright panels / portraits.
 *  0 SPAWN PORTAL: high-contrast warning ring (dark keyline) that fills clockwise with progress,
 *    a closing inner ring and a bold "!" - something is about to appear HERE
 *  1 AEGIS SHIELD: thin clean cobalt bubble (clusters stay legible) with one sweeping glint
 *  2 HIJACK SIPHON: solid amber ring + inward pulses around a draining leech (no dashes)
 *  3 EDGE CHEVRON: inward-pointing double chevron pinned to the screen border near a portal
 *  4 BOSS CHARGE: boss-centred attack wind-up ring (fill + arc, no glyph)
 *  5 PORTAL ECHO: inner concentric ring of a bigger portal (no glyph)
 */
const RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }

  void main() {
    float opacity = vMeta.x;
    float progress = clamp(vMeta.y, 0.0, 1.0);
    float style = vMeta.z;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float ang = atan(p.x, p.y);
    if (ang < 0.0) ang += 6.2831853;
    float a01 = ang / 6.2831853;

    vec3 col = vColor;
    float alpha = 0.0;
    float dark = 0.0;   // premultiplied black backing (contrast)

    if (style < 0.5 || (style > 3.5)) {
      if (r > 1.0) discard;
      // PORTAL / BOSS CHARGE / ECHO
      float urgent = smoothstep(0.55, 1.0, progress);
      float blink = 0.75 + 0.25 * step(0.5, fract(uTime * mix(4.0, 12.0, urgent) + vSeed));
      float outer = 1.0 - smoothstep(0.045, 0.075, abs(r - 0.86));
      float keyline = (1.0 - smoothstep(0.02, 0.04, abs(r - 0.955))) + (1.0 - smoothstep(0.015, 0.03, abs(r - 0.765)));
      float arc = step(a01, progress) * (1.0 - smoothstep(0.03, 0.05, abs(r - 0.86)));
      float sector = step(a01, progress) * (1.0 - smoothstep(0.72, 0.76, r));
      float closing = 1.0 - smoothstep(0.015, 0.04, abs(r - mix(0.7, 0.14, progress)));
      float glyph = 0.0;
      float glyphEdge = 0.0;
      if (style < 0.5) {
        // Bold "!" (bar + dot) with a dark stroke so it reads on anything
        float bar = sdBox(p - vec2(0.0, 0.17), vec2(0.085 - 0.03 * (0.17 - p.y), 0.3)) - 0.02;
        float dotD = length(p - vec2(0.0, -0.34)) - 0.1;
        float g = min(bar, dotD);
        glyph = 1.0 - smoothstep(-0.01, 0.015, g);
        glyphEdge = (1.0 - smoothstep(0.015, 0.075, g)) * (1.0 - glyph);
      }
      // Boss-centred charge rings sit over the reactor: no fill / dark backing there
      float portal = 1.0 - step(3.5, style) * (1.0 - step(4.5, style));
      float fillA = sector * (0.16 + 0.12 * urgent) * (1.0 - glyph) * (1.0 - glyphEdge) * portal;
      float ringA = outer * blink * 0.95 + arc * 0.4 + closing * 0.55;
      alpha = ringA + fillA + glyph * 0.98;
      dark = (keyline * 0.6 + (1.0 - smoothstep(0.7, 0.78, r)) * 0.22 * (1.0 - glyph)) * portal + glyphEdge * 0.7;
      col = (vColor * (ringA + fillA) + mix(vColor, vec3(1.0), 0.7) * glyph * 0.98) / max(alpha, 1e-3);
      col = mix(col, vec3(1.0), clamp(arc * 0.25 + closing * 0.35, 0.0, 1.0));
    } else if (style < 1.5) {
      if (r > 1.0) discard;
      // AEGIS SHIELD BUBBLE: thin clean rim + faint fill + one sweeping glint
      float rim = 1.0 - smoothstep(0.018, 0.04, abs(r - 0.93));
      float inside = 1.0 - smoothstep(0.9, 0.95, r);
      float arcHi = pow(max(0.0, cos((a01 - fract(uTime * 0.4 + vSeed)) * 6.2831853)), 10.0) * (1.0 - smoothstep(0.03, 0.06, abs(r - 0.93)));
      alpha = clamp(rim * 0.62 + arcHi * 0.5 + inside * 0.035, 0.0, 1.0);
      col = mix(vColor, vec3(0.85, 0.9, 1.0), clamp(arcHi, 0.0, 1.0));
    } else if (style < 2.5) {
      if (r > 1.0) discard;
      // HIJACK SIPHON (amber): solid thin ring + inward pulses
      float ring = 1.0 - smoothstep(0.025, 0.05, abs(r - 0.86));
      float pulseR = 1.0 - fract(uTime * 1.6 + vSeed);
      float pulse = (1.0 - smoothstep(0.0, 0.04, abs(r - pulseR * 0.8))) * pulseR;
      alpha = clamp(ring * 0.85 + pulse * 0.5, 0.0, 1.0);
      col = mix(vColor, vec3(1.0), ring * 0.2);
    } else {
      // EDGE CHEVRON (local +y points into the arena): bold double chevron, dark stroke
      vec2 q = p;
      float bob = 0.06 * sin(uTime * 9.0 + vSeed * 4.0);
      float c1 = abs(q.y - 0.05 - bob + abs(q.x) * 0.95) - 0.13;
      float c2 = abs(q.y + 0.42 - bob * 0.6 + abs(q.x) * 0.95) - 0.1;
      float span = step(abs(q.x), 0.72);
      float d1 = max(c1, abs(q.x) - 0.72);
      float d2 = max(c2, abs(q.x) - 0.6);
      float chev = (1.0 - smoothstep(-0.01, 0.02, d1)) + (1.0 - smoothstep(-0.01, 0.02, d2)) * 0.7;
      float edge = (1.0 - smoothstep(0.02, 0.08, min(d1, d2))) * (1.0 - clamp(chev, 0.0, 1.0));
      float blink = 0.7 + 0.3 * step(0.5, fract(uTime * 6.0 + vSeed));
      alpha = clamp(chev, 0.0, 1.0) * blink * span;
      dark = edge * 0.75 * span;
      col = mix(vColor, vec3(1.0), 0.25);
    }
    alpha = clamp(alpha, 0.0, 1.0);
    float outA = clamp(alpha + dark * (1.0 - alpha), 0.0, 1.0) * opacity;
    if (outA < 0.02) discard;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha * opacity, outA);
  }
`;

const LANE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    float opacity = vMeta.x;
    float len = max(1.0, vMeta.z);
    float distY = abs(vUv.y - 0.5) * 2.0;

    float rail = smoothstep(0.84, 0.96, distY) * (1.0 - smoothstep(0.96, 1.0, distY));
    float chevronPattern = fract(vUv.x * len * 0.65 - uTime * 4.5 - distY * 0.55);
    float chevron = smoothstep(0.45, 0.55, chevronPattern) * (1.0 - smoothstep(0.75, 0.85, chevronPattern));
    float body = (1.0 - smoothstep(0.0, 0.95, distY)) * (0.16 + 0.42 * chevron);

    float alpha = clamp(rail * 1.15 + body, 0.0, 1.0) * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0), clamp(rail * 0.55 + chevron * 0.3, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

const createInstancedQuad = (maxCount: number) => {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4));
  geo.setAttribute('aClear', new THREE.InstancedBufferAttribute(new Float32Array(maxCount), 1));
  return geo;
};

/**
 * MAX blending for beams (premultiplied output): overlapping / crossing lasers keep their own
 * hue and brightness instead of summing into a flat white slab ("tone-mapped" additive).
 */
const MAX_BLENDING = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.MaxEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.MaxEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

/** Premultiplied "over": warning rings carry a dark contrast keyline under their colour. */
const PREMULTIPLIED_OVER = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;

type TelegraphBlend = 'max' | 'glow' | 'over';

const createTelegraphMaterial = (fragmentShader: string, blend: TelegraphBlend = 'glow') =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    // Beams pass UNDER enemy bodies (depth-tested at BEAM_Z): a laser never recolours or whites
    // out the silhouette it crosses, and the boss keeps its outline while firing.
    depthTest: blend === 'max',
    side: THREE.DoubleSide,
    ...(blend === 'max' ? MAX_BLENDING : blend === 'over' ? PREMULTIPLIED_OVER : GLOW_BLENDING),
  });

// --- Colour-grammar enforcement for logic-supplied telegraph colours (zero allocation) ---
const RING_STYLE_PORTAL = 0;
const RING_STYLE_SHIELD = 1;
const RING_STYLE_SIPHON = 2;
const RING_STYLE_EDGE_CHEVRON = 3;
const RING_STYLE_BOSS_CHARGE = 4;
const RING_STYLE_ECHO = 5;
const TETHER_STYLE_LINK = 0;
const TETHER_STYLE_SOCKET = 1;
const SHIELD_HEX = PALETTE.COBALT.LIGHT;
const SIPHON_HEX = PALETTE.HIJACK.AMBER;

const hueOf = (r: number, g: number, b: number): number => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const c = max - min;
  if (c < 1e-4) return -1;
  let h: number;
  if (max === r) h = ((g - b) / c) % 6;
  else if (max === g) h = (b - r) / c + 2;
  else h = (r - g) / c + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
};

/**
 * Pink / magenta / violet belong to enemy bullets and cyan to the player: any telegraph that
 * arrives in those hues is re-voiced in the warning language (or crimson-red for pinkish reds).
 */
const enforceTelegraphHue = (out: Float32Array, o: number, fallbackHex: string, remapCyan: boolean) => {
  const r = out[o];
  const g = out[o + 1];
  const b = out[o + 2];
  const max = Math.max(r, g, b);
  const sat = max > 0 ? (max - Math.min(r, g, b)) / max : 0;
  if (sat < 0.25) return;
  const h = hueOf(r, g, b);
  if (h >= 336 && h < 352) {
    writeHexRGB(PALETTE.DAMAGE.RED, out, o);
  } else if ((h >= 262 && h < 336) || (remapCyan && h >= 168 && h <= 200)) {
    writeHexRGB(fallbackHex, out, o);
  }
};

const writeSegmentMatrix = (
  imArray: Float32Array,
  index: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  z: number
): number => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const safeLen = len > 1e-4 ? len : 0.001;
  const cos = dx / safeLen;
  const sin = dy / safeLen;
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;

  const o = index * 16;
  imArray[o + 0] = cos * safeLen;
  imArray[o + 1] = sin * safeLen;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = -sin * width;
  imArray[o + 5] = cos * width;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = mx;
  imArray[o + 13] = my;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;

  return safeLen;
};

const writeCircleMatrix = (
  imArray: Float32Array,
  index: number,
  x: number,
  y: number,
  radius: number,
  z: number
) => {
  const d = Math.max(0.05, radius * 2);
  const o = index * 16;
  imArray[o + 0] = d;
  imArray[o + 1] = 0;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = 0;
  imArray[o + 5] = d;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = x;
  imArray[o + 13] = y;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;
};

const flushInstancedBuffers = (mesh: THREE.InstancedMesh, count: number) => {
  mesh.count = count;
  if (count === 0) return;

  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;

  const colorAttr = mesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
  colorAttr.clearUpdateRanges();
  colorAttr.addUpdateRange(0, count * 3);
  colorAttr.needsUpdate = true;

  const metaAttr = mesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute;
  metaAttr.clearUpdateRanges();
  metaAttr.addUpdateRange(0, count * 4);
  metaAttr.needsUpdate = true;
};

/** Rendered quad width per beam phase (world units): warnings draw the whole lethal lane. */
const beamQuadWidth = (phase: 'locking' | 'locked' | 'firing', width: number) => {
  if (phase === 'firing') return Math.max(1.0, width) * 2.4;
  return (Math.max(LETHAL_HALF_WIDTH, width * 0.5) + 0.38) * 2;
};

/** Rotated square instance (local +y = (dirX, dirY)) for border chevrons. */
const writeOrientedMatrix = (
  imArray: Float32Array,
  index: number,
  x: number,
  y: number,
  dirX: number,
  dirY: number,
  size: number,
  z: number
) => {
  const o = index * 16;
  imArray[o + 0] = dirY * size;
  imArray[o + 1] = -dirX * size;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = dirX * size;
  imArray[o + 5] = dirY * size;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = x;
  imArray[o + 13] = y;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;
};

export const TelegraphActor = () => {
  const beamRef = useRef<THREE.InstancedMesh>(null);
  const tetherRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const laneRef = useRef<THREE.InstancedMesh>(null);

  const pool = useMemo(
    () => ({
      beamGeo: createInstancedQuad(MAX_BEAMS),
      beamMat: createTelegraphMaterial(BEAM_FRAG, 'max'),
      tetherGeo: createInstancedQuad(MAX_TETHERS),
      tetherMat: createTelegraphMaterial(TETHER_FRAG),
      ringGeo: createInstancedQuad(MAX_RINGS + MAX_EDGE_CHEVRONS),
      ringMat: createTelegraphMaterial(RING_FRAG, 'over'),
      laneGeo: createInstancedQuad(MAX_LANES),
      laneMat: createTelegraphMaterial(LANE_FRAG),
    }),
    []
  );

  useEffect(() => {
    return () => {
      pool.beamGeo.dispose();
      pool.beamMat.dispose();
      pool.tetherGeo.dispose();
      pool.tetherMat.dispose();
      pool.ringGeo.dispose();
      pool.ringMat.dispose();
      pool.laneGeo.dispose();
      pool.laneMat.dispose();
    };
  }, [pool]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    pool.beamMat.uniforms.uTime.value = t;
    pool.tetherMat.uniforms.uTime.value = t;
    pool.ringMat.uniforms.uTime.value = t;
    pool.laneMat.uniforms.uTime.value = t;

    // 1. Beams (Splicer & Boss Sweeps)
    const beamMesh = beamRef.current;
    if (beamMesh) {
      const beams = TelegraphBuffer.beams;
      const count = Math.min(beams.length, MAX_BEAMS);
      if (count > 0) {
        const im = beamMesh.instanceMatrix.array as Float32Array;
        const colors = (beamMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (beamMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        const clears = (beamMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute).array as Float32Array;
        const bossOn = WorldFX.bossActive === 1;
        const bossClear = WorldFX.bossRadius * 1.04;

        for (let i = 0; i < count; i++) {
          const b = beams[i];
          const quadW = beamQuadWidth(b.phase, b.width);
          // Firing beams render above locking/locked telegraphs
          const z = BEAM_Z + (b.phase === 'firing' ? 0.06 : 0.04);
          const len = writeSegmentMatrix(im, i, b.x1, b.y1, b.x2, b.y2, quadW, z);
          // Colour is fixed per phase in the shader (warning yellow-white / lethal red-orange)
          writeHexRGB(b.phase === 'firing' ? PALETTE.WARNING.LETHAL : PALETTE.WARNING.DASH, colors, i * 3);

          // Beams fired from the boss emerge from its armour rim so its silhouette never whites out
          let clear = 0.35;
          if (bossOn) {
            const dx = b.x1 - WorldFX.bossX;
            const dy = b.y1 - WorldFX.bossY;
            if (dx * dx + dy * dy < 1.0) clear = bossClear;
          }
          clears[i] = clear;

          const m = i * 4;
          metas[m] = b.opacity;
          metas[m + 1] = b.phase === 'locking' ? 0 : b.phase === 'locked' ? 1 : 2;
          metas[m + 2] = len;
          metas[m + 3] = quadW;
        }
        const clearAttr = beamMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute;
        clearAttr.clearUpdateRanges();
        clearAttr.addUpdateRange(0, count);
        clearAttr.needsUpdate = true;
      }
      flushInstancedBuffers(beamMesh, count);
    }

    // 2. Tethers (Aegis Shield Links, Leech hijack drains, dash slipstream)
    const tetherMesh = tetherRef.current;
    if (tetherMesh) {
      const tethers = TelegraphBuffer.tethers;
      const count = Math.min(tethers.length, MAX_TETHERS);
      if (count > 0) {
        const im = tetherMesh.instanceMatrix.array as Float32Array;
        const colors = (tetherMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (tetherMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < count; i++) {
          const tr = tethers[i];
          // Hijack drains (amber) plug into a socket glyph drawn just past the panel anchor
          const socket = tr.color === SIPHON_HEX;
          const quadW = socket ? 0.8 : 0.36;
          const dx = tr.x2 - tr.x1;
          const dy = tr.y2 - tr.y1;
          const linkLen = Math.hypot(dx, dy);
          let ex = tr.x2;
          let ey = tr.y2;
          if (socket && linkLen > 1e-4) {
            ex += (dx / linkLen) * SOCKET_EXT;
            ey += (dy / linkLen) * SOCKET_EXT;
          }
          writeSegmentMatrix(im, i, tr.x1, tr.y1, ex, ey, quadW, TELEGRAPH_Z + 0.02);
          writeHexRGB(tr.color, colors, i * 3);
          // (cyan stays: the player's own dash slipstream uses it)
          enforceTelegraphHue(colors, i * 3, SIPHON_HEX, false);

          const m = i * 4;
          metas[m] = tr.opacity;
          metas[m + 1] = socket ? TETHER_STYLE_SOCKET : TETHER_STYLE_LINK;
          metas[m + 2] = Math.max(0.3, linkLen);
          metas[m + 3] = quadW;
        }
      }
      flushInstancedBuffers(tetherMesh, count);
    }

    // 3. Spawn Telegraph Rings (+ border chevrons for portals near the screen edge)
    const ringMesh = ringRef.current;
    if (ringMesh) {
      const rings = TelegraphBuffer.rings;
      const ringCount = Math.min(rings.length, MAX_RINGS);
      let count = 0;
      if (ringCount > 0) {
        const im = ringMesh.instanceMatrix.array as Float32Array;
        const colors = (ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (ringMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const bossOn = WorldFX.bossActive === 1;
        const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 : 20;
        const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 : 11.25;
        let chevrons = 0;

        for (let i = 0; i < ringCount; i++) {
          const r = rings[i];
          let style = r.color === SHIELD_HEX ? RING_STYLE_SHIELD : r.color === SIPHON_HEX ? RING_STYLE_SIPHON : RING_STYLE_PORTAL;
          if (style === RING_STYLE_PORTAL) {
            if (bossOn) {
              const bx = r.x - WorldFX.bossX;
              const by = r.y - WorldFX.bossY;
              if (bx * bx + by * by < 0.64) style = RING_STYLE_BOSS_CHARGE;
            }
            if (style === RING_STYLE_PORTAL && i > 0) {
              // Inner echo of the portal pushed just before it (boss spawn double ring)
              const prev = rings[i - 1];
              if (Math.abs(prev.x - r.x) + Math.abs(prev.y - r.y) < 0.01 && prev.radius > r.radius) style = RING_STYLE_ECHO;
            }
          }
          const drawR = style === RING_STYLE_SHIELD ? r.radius * 1.12 : style === RING_STYLE_PORTAL ? r.radius * 1.18 : r.radius;
          writeCircleMatrix(im, count, r.x, r.y, drawR, TELEGRAPH_Z);
          writeHexRGB(r.color, colors, count * 3);
          if (style !== RING_STYLE_SHIELD && style !== RING_STYLE_SIPHON) {
            enforceTelegraphHue(colors, count * 3, PALETTE.WARNING.DASH, true);
          }
          let m = count * 4;
          metas[m] = style === RING_STYLE_PORTAL ? Math.min(1, r.opacity * 1.2) : r.opacity;
          metas[m + 1] = r.progress;
          metas[m + 2] = style;
          metas[m + 3] = drawR * 2;
          count++;

          // Border chevron: a portal in the outer 15% of the screen (or off it) is flagged at the edge
          if (style !== RING_STYLE_PORTAL || chevrons >= MAX_EDGE_CHEVRONS) continue;
          const gapX = (halfW - Math.abs(r.x)) / (halfW * 2);
          const gapY = (halfH - Math.abs(r.y)) / (halfH * 2);
          if (gapX > EDGE_ZONE && gapY > EDGE_ZONE) continue;
          let cx: number;
          let cy: number;
          let dirX = 0;
          let dirY = 0;
          if (gapX <= gapY) {
            dirX = r.x > 0 ? -1 : 1;
            cx = -dirX * (halfW - EDGE_INSET_X);
            cy = Math.max(-halfH + EDGE_INSET_BOTTOM, Math.min(halfH - EDGE_INSET_TOP, r.y));
          } else {
            dirY = r.y > 0 ? -1 : 1;
            cy = r.y > 0 ? halfH - EDGE_INSET_TOP : -halfH + EDGE_INSET_BOTTOM;
            cx = Math.max(-halfW + EDGE_INSET_X, Math.min(halfW - EDGE_INSET_X, r.x));
          }
          // A portal hugging the border would hide its own chevron: step the chevron inward past it
          const ox = cx - r.x;
          const oy = cy - r.y;
          const clearR = drawR + CHEVRON_SIZE * 0.55;
          if (ox * ox + oy * oy < clearR * clearR) {
            cx = r.x + dirX * clearR;
            cy = r.y + dirY * clearR;
          }
          writeOrientedMatrix(im, count, cx, cy, dirX, dirY, CHEVRON_SIZE, TELEGRAPH_Z + 0.03);
          colors[count * 3] = colors[(count - 1) * 3];
          colors[count * 3 + 1] = colors[(count - 1) * 3 + 1];
          colors[count * 3 + 2] = colors[(count - 1) * 3 + 2];
          m = count * 4;
          metas[m] = Math.min(1, r.opacity + 0.15);
          metas[m + 1] = r.progress;
          metas[m + 2] = RING_STYLE_EDGE_CHEVRON;
          metas[m + 3] = CHEVRON_SIZE;
          count++;
          chevrons++;
        }
      }
      flushInstancedBuffers(ringMesh, count);
    }

    // 4. Boss Dash Slam Lanes / Player dash slipstream
    const laneMesh = laneRef.current;
    if (laneMesh) {
      const lanes = TelegraphBuffer.lanes;
      const count = Math.min(lanes.length, MAX_LANES);
      if (count > 0) {
        const im = laneMesh.instanceMatrix.array as Float32Array;
        const colors = (laneMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (laneMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < count; i++) {
          const l = lanes[i];
          const len = writeSegmentMatrix(im, i, l.x1, l.y1, l.x2, l.y2, l.width, TELEGRAPH_Z + 0.01);
          writeHexRGB(l.color, colors, i * 3);
          enforceTelegraphHue(colors, i * 3, PALETTE.WARNING.DASH, false);

          const m = i * 4;
          metas[m] = l.opacity;
          metas[m + 1] = 0;
          metas[m + 2] = len;
          metas[m + 3] = l.width;
        }
      }
      flushInstancedBuffers(laneMesh, count);
    }
  });

  return (
    <group name="telegraph_actor">
      <instancedMesh ref={ringRef} args={[pool.ringGeo, pool.ringMat, MAX_RINGS + MAX_EDGE_CHEVRONS]} frustumCulled={false} renderOrder={10} />
      <instancedMesh ref={laneRef} args={[pool.laneGeo, pool.laneMat, MAX_LANES]} frustumCulled={false} renderOrder={11} />
      <instancedMesh ref={tetherRef} args={[pool.tetherGeo, pool.tetherMat, MAX_TETHERS]} frustumCulled={false} renderOrder={12} />
      <instancedMesh ref={beamRef} args={[pool.beamGeo, pool.beamMat, MAX_BEAMS]} frustumCulled={false} renderOrder={13} />
    </group>
  );
};
