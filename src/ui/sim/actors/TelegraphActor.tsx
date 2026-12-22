import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { hexToPacked, packedR, packedG, packedB, writeHexRGB } from '@/engine/graphics/ColorUtils';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { PALETTE } from '@/engine/config/Palette';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_EDGE_CHEVRONS = 24;
const MAX_LANES = 16;

// Spawn-warning edge chevrons: a marker within this fraction of the screen (per axis, measured
// from the edge) also gets an inward-pointing chevron pinned to that screen border
const EDGE_ZONE = 0.15;
const CHEVRON_SIZE = 1.5;

/**
 * ARENA SAFE AREA (screen pixels): the HUD header (top bar + stage strip) and the footer log
 * strip are DOM layers above the canvas. Warnings are clamped inside this area so a spawn marker
 * is never sliced in half by the header / footer.
 */
const SAFE_TOP_PX = 84;
const SAFE_BOTTOM_PX = 38;
const SAFE_SIDE_PX = 8;
/** Spawn markers whose centres land within this distance (world units) merge into one marker. */
const MERGE_DIST = 1.5;
const MAX_PIPS = 6;

// Hijack-drain tethers end in a socket glyph drawn past the panel anchor (world units)
const SOCKET_EXT = 0.55;

const TELEGRAPH_Z = 0.35;
// Behind every opaque enemy body (z ~ 0) and its dark outline shell (pushed back ~6 units)
const BEAM_Z = -8;

// Lethal beam corridor half-width used by the AI hit tests (~0.7..0.85). Warning lanes are drawn
// on this edge so the player reads the real hazard lane.
const LETHAL_HALF_WIDTH = 0.8;
/** Emitter glyph half-size (world units). */
const EMITTER_SIZE = 1.05;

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
 * BEAM LANES (Round 4, contract 6). The renderer owns the warning language and IGNORES the colour
 * the logic passes. For 'locking' / 'locked', vMeta.x is the PHASE PROGRESS (0 -> 1 = about to
 * transition / fire) and the quad starts at the emitter (x1, y1):
 *  0 'locking' -> thin DASHED WHITE outline of the lethal lane edges only (dark keyline so it reads
 *                 on bright panels), a barely-there interior; dashes crawl away from the emitter
 *  1 'locked'  -> pulsing white/red outline + a RED FILL SWEEP that grows from the emitter along
 *                 the lane as progress -> 1, led by a bright scan front: a readable countdown.
 *                 Interior stays translucent (scanlined) - it never reads as a solid beam
 *  2 'firing'  -> thick white-hot core + saturated red-orange body + falloff glow, a dark separator
 *                 band so two crossing firing beams stay distinct
 * Output is premultiplied for "over" blending. Beams start at vClear world units from the emitter.
 * vMeta = (progress | opacity, phase, length, quadWidthWorld)
 * aColor = (visibleLength, laneHalfWidth, unused) - lane colours are fixed by phase
 */
const BEAM_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;
  varying float vClear;

  const vec3 RED = vec3(1.0, 0.231, 0.188);       // #FF3B30
  const vec3 LETHAL = vec3(1.0, 0.29, 0.122);     // #FF4A1F
  const vec3 HOT = vec3(1.0, 0.66, 0.48);

  void main() {
    float prog = clamp(vMeta.x, 0.0, 1.0);
    float phase = vMeta.y;
    float len = max(1.0, vMeta.z);
    float halfW = max(0.01, vMeta.w * 0.5);
    float d = abs(vUv.y - 0.5) * 2.0 * halfW;   // world-unit distance from the beam axis
    float along = vUv.x * len;                   // world-unit distance from the emitter
    float start = max(0.0, vClear);
    float visLen = clamp(vColor.x, start + 1.0, len);
    float lane = max(0.3, vColor.y);
    float ends = smoothstep(start, start + 0.3, along) * (1.0 - smoothstep(len - 2.0, len, along));

    vec3 pre;
    float a;
    if (phase < 0.5) {
      // LOCKING: thin dashed white lane edges, faint interior, brightening with progress
      float edgeD = abs(d - lane);
      float line = 1.0 - smoothstep(0.02, 0.045, edgeD);
      float key = (1.0 - smoothstep(0.045, 0.095, edgeD)) * (1.0 - line);
      float dash = step(0.42, fract((along - start) * 0.85 - uTime * 2.0 + vSeed));
      float lineA = line * dash * (0.42 + 0.5 * prog);
      float keyA = key * dash * 0.4;
      float inLane = 1.0 - smoothstep(lane - 0.04, lane, d);
      float fillA = inLane * (0.025 + 0.045 * prog);
      pre = vec3(1.0) * lineA + RED * fillA;
      a = lineA + keyA + fillA;
    } else if (phase < 1.5) {
      // LOCKED: pulsing white / red outline + red fill sweep from the emitter (countdown to fire)
      float beat = 0.5 + 0.5 * sin(uTime * mix(8.0, 22.0, prog) + vSeed * 6.0);
      float front = start + prog * (visLen - start);
      float swept = 1.0 - smoothstep(front - 0.06, front + 0.06, along);
      // rails: thin pulsing white ahead of the sweep, thick hot red behind it (the countdown also
      // reads on the rails themselves over busy backgrounds)
      float edgeD = abs(d - lane);
      float railW = mix(0.032, 0.07, swept);
      float line = 1.0 - smoothstep(railW, railW + 0.035, edgeD);
      float key = (1.0 - smoothstep(railW + 0.035, railW + 0.1, edgeD)) * (1.0 - line);
      vec3 lineCol = mix(mix(vec3(1.0), RED, beat * 0.7), mix(RED, vec3(1.0), 0.25 * beat), swept);
      float inLane = 1.0 - smoothstep(lane - 0.05, lane, d);
      float scan = 0.72 + 0.28 * step(0.5, fract((along - start) * 1.6 - uTime * 1.2));
      float fillA = inLane * (swept * (0.17 + 0.1 * prog) * scan + (1.0 - swept) * 0.03);
      float frontA = (1.0 - smoothstep(0.0, 0.14, abs(along - front))) * inLane * (0.8 + 0.2 * beat);
      float lineA = line * mix(0.72 + 0.28 * beat, 0.95, swept);
      pre = lineCol * lineA + RED * fillA + mix(RED, vec3(1.0), 0.6) * frontA;
      a = lineA + key * 0.55 + fillA + frontA;
    } else {
      // FIRING: thick white-hot core, red-orange body, distance-thinned glow, dark separator band
      float w = clamp(halfW / 1.2, 0.5, 1.25);
      float core = 1.0 - smoothstep(w * 0.2, w * 0.3, d);
      float body = 1.0 - smoothstep(w * 0.5, w * 0.64, d);
      float sep = smoothstep(w * 0.6, w * 0.68, d) * (1.0 - smoothstep(w * 0.78, w * 0.9, d));
      float far = smoothstep(4.0, 26.0, along - start);
      float glow = exp(-pow(d / w, 2.0) * 2.2) * mix(0.42, 0.14, far) * (1.0 - body);
      float ripple = 0.86 + 0.14 * sin(along * 2.4 - uTime * 42.0);
      float surge = 0.94 + 0.06 * sin(uTime * 61.0 + vSeed * 9.0);
      vec3 bodyCol = mix(LETHAL, HOT, (1.0 - smoothstep(w * 0.3, w * 0.5, d)) * 0.7);
      float bodyA = body * mix(0.95, 0.8, far) * ripple;
      float coreA = core * surge;
      pre = mix(bodyCol * bodyA, vec3(1.0), coreA) + LETHAL * glow;
      a = max(bodyA, coreA) + glow + sep * 0.45 * (1.0 - body);
    }
    float alpha = clamp(a, 0.0, 1.0) * ends;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(min(pre * ends, vec3(alpha)), alpha);
  }
`;

/**
 * EMITTER GLYPH (contract 6): drawn at each beam's emitter, local +y = beam direction.
 *  locking -> thin white ring with a notch facing the lane, a red countdown arc that fills
 *             clockwise with progress, brightening as it charges
 *  locked  -> thicker ring pulsing white / red, full red arc, a solid chevron in the notch
 *  firing  -> muzzle flash: white-hot core + red-orange spikes along the beam axis
 * Premultiplied "over" with a dark contrast keyline; the centre stays open so the emitter
 * (splicer nose / boss rim) is never hidden.
 * vMeta = (progress, phase, size, 0)
 */
const EMITTER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vMeta;
  varying float vSeed;

  const vec3 RED = vec3(1.0, 0.231, 0.188);
  const vec3 LETHAL = vec3(1.0, 0.29, 0.122);

  void main() {
    float prog = clamp(vMeta.x, 0.0, 1.0);
    float phase = vMeta.y;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.x, p.y);            // 0 = along the beam, clockwise positive
    float a01 = fract(ang / 6.2831853 + 1.0);
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    float dark = 0.0;

    if (phase < 1.5) {
      float locked = step(0.5, phase);
      float beat = 0.5 + 0.5 * sin(uTime * mix(9.0, 20.0, prog) + vSeed * 5.0);
      float heat = mix(0.45 + 0.55 * prog, 1.0, locked);
      // notch facing the lane
      float notch = smoothstep(0.2, 0.32, abs(ang));
      float ringW = mix(0.035, 0.06, locked);
      float ring = (1.0 - smoothstep(ringW, ringW + 0.03, abs(r - 0.72))) * notch;
      float key = (1.0 - smoothstep(0.0, 0.05, abs(r - 0.72) - ringW - 0.03)) * (1.0 - ring) * notch;
      // countdown arc just outside the ring
      float arcBand = 1.0 - smoothstep(0.04, 0.065, abs(r - 0.86));
      float arc = arcBand * step(a01, mix(prog, 1.0, locked)) * notch;
      float arcTrack = arcBand * notch * (1.0 - arc) * 0.25;
      // four ticks
      float tick = (1.0 - smoothstep(0.02, 0.04, min(abs(p.x), abs(p.y)))) * step(0.93, r) * (1.0 - step(0.99, r));
      // chevron in the notch pointing down the lane (solid when locked)
      vec2 q = p - vec2(0.0, 0.66);
      float chev = abs(q.y + abs(q.x) * 1.1) - 0.05;
      float chevA = (1.0 - smoothstep(-0.01, 0.02, max(chev, abs(q.x) - 0.2))) * mix(0.5 + 0.4 * prog, 1.0, locked);
      vec3 ringCol = mix(vec3(1.0), RED, locked * beat * 0.75);
      float ringA = ring * heat;
      col = ringCol * ringA + RED * arc + vec3(1.0) * tick * heat * 0.8 + mix(vec3(1.0), RED, locked * beat) * chevA + RED * arcTrack;
      alpha = ringA + arc + tick * heat * 0.8 + chevA + arcTrack;
      dark = key * 0.55 + (1.0 - smoothstep(0.0, 0.04, abs(r - 0.86) - 0.07)) * 0.3 * notch;
    } else {
      // MUZZLE FLASH
      float flick = 0.85 + 0.15 * sin(uTime * 53.0 + vSeed * 11.0);
      float core = exp(-r * r * 22.0);
      float glow = exp(-r * r * 4.5) * 0.55;
      float spikeAlong = exp(-p.x * p.x * 90.0) * pow(max(0.0, 1.0 - abs(p.y)), 1.4);
      float spikeCross = exp(-p.y * p.y * 120.0) * pow(max(0.0, 1.0 - abs(p.x) * 1.6), 1.6) * 0.7;
      float hot = clamp(core * 1.4 + spikeAlong * 0.5, 0.0, 1.0);
      alpha = clamp(core * 1.2 + glow + spikeAlong + spikeCross, 0.0, 1.0) * flick;
      col = mix(LETHAL, vec3(1.0), hot) * alpha;
    }
    alpha = clamp(alpha, 0.0, 1.0);
    float outA = clamp(alpha + dark * (1.0 - alpha), 0.0, 1.0);
    if (outA < 0.01) discard;
    gl_FragColor = vec4(min(col, vec3(alpha)), outA);
  }
`;

/**
 * Tethers are NON-lethal links and must never look like warnings (dashes = warnings):
 * a CONTINUOUS spine carrying a chain of diamond "data packets" with an arrowhead every third link,
 * all flowing from (x1,y1) towards (x2,y2). No glow halo, so they can never be mistaken for a beam.
 * Hijack drains (vMeta.y = 1) are an AMBER DIAMOND CHAIN (#FF9F1A) with dark-keylined beads that
 * plug into a socket glyph at the drained panel's edge. Premultiplied "over".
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
    float hijack = step(0.5, style);
    float len = max(0.3, vMeta.z);
    float ext = hijack * ${SOCKET_EXT.toFixed(2)};
    float halfW = max(0.01, vMeta.w * 0.5);
    float y = (vUv.y - 0.5) * 2.0 * halfW;
    float ay = abs(y);
    float along = vUv.x * (len + ext);

    float onLink = 1.0 - step(len, along);
    float spine = (1.0 - smoothstep(mix(0.012, 0.022, hijack), mix(0.03, 0.042, hijack), ay)) * mix(0.42, 0.7, hijack) * onLink;

    // hijack drains carry chunkier packets (the amber chain must read at a glance)
    float sz = mix(1.0, 1.9, hijack);
    float period = mix(0.62, 0.48, hijack) * sz;
    float cellPos = (along - uTime * 3.6) / period - vSeed;
    float cell = floor(cellPos);
    float ux = (fract(cellPos) - 0.5) * period / sz;     // bead-space units within the cell
    float by = ay / sz;
    float isArrow = step(mod(cell, 3.0), 0.5) * (1.0 - hijack);
    // diamond bead (+ dark keyline around hijack beads)
    float dd = abs(ux) / 0.12 + by / 0.085;
    float diamond = 1.0 - smoothstep(0.72, 1.0, dd);
    float beadKey = (1.0 - smoothstep(1.0, 1.55, dd)) * (1.0 - diamond) * hijack;
    // arrowhead chevron pointing along the flow (towards the target)
    float arm = abs((0.13 - ux) - by * 1.35) * 0.6;
    float chevron = (1.0 - smoothstep(0.016, 0.036, arm)) * step(by, 0.15) * step(-0.08, ux) * step(ux, 0.14);
    float bead = mix(diamond, chevron, isArrow);
    float linkFade = smoothstep(0.0, 0.45, along) * (1.0 - smoothstep(len - 0.35, len, along));
    float packets = bead * linkFade * onLink;
    float hot = (1.0 - smoothstep(0.0, 0.45, dd)) * (1.0 - isArrow) * linkFade * onLink;

    float socket = 0.0;
    float socketKey = 0.0;
    if (hijack > 0.5) {
      // Socket glyph at the drained panel: ring + square plug + a ring collapsing into it
      vec2 q = vec2(along - len, y);
      float r = length(q);
      float ring = 1.0 - smoothstep(0.03, 0.055, abs(r - 0.3));
      float plug = 1.0 - smoothstep(0.075, 0.1, max(abs(q.x), abs(q.y)));
      float absorb = fract(uTime * 1.6 + vSeed);
      float pull = (1.0 - smoothstep(0.0, 0.035, abs(r - mix(0.52, 0.14, absorb)))) * (1.0 - absorb);
      socket = ring * 0.95 + plug * 0.9 + pull * 0.6;
      socketKey = (1.0 - smoothstep(0.0, 0.06, abs(r - 0.3) - 0.055)) * (1.0 - clamp(socket, 0.0, 1.0));
    }

    float alpha = clamp(spine * linkFade + packets * 0.95 + socket, 0.0, 1.0) * opacity;
    float dark = clamp(beadKey * linkFade * onLink * 0.7 + socketKey * 0.6, 0.0, 1.0) * opacity;
    float outA = clamp(alpha + dark * (1.0 - alpha), 0.0, 1.0);
    if (outA < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0), clamp(hot * 0.55 + socket * 0.2, 0.0, 1.0));
    gl_FragColor = vec4(col * alpha, outA);
  }
`;

/**
 * Telegraph rings by meaning (vMeta.z = style). Premultiplied "over" so warnings carry a dark
 * contrast backing on bright panels / portraits. aClear = merged count (+100 if over the boss).
 *  0 SPAWN MARKER: white ring + dark keylines, a RED progress arc + translucent red sector sweep
 *    (fills clockwise with progress), a closing inner ring and a bold white "!". Merged markers
 *    show one pip per incoming arrival. A marker over the boss gets a solid dark backing disc and
 *    a double white outline so it can never read as a boss part.
 *  1 AEGIS SHIELD: thin clean cobalt bubble (clusters stay legible) with one sweeping glint
 *  2 HIJACK SIPHON: solid amber ring + inward pulses around a draining leech (no dashes)
 *  3 EDGE CHEVRON: inward-pointing double chevron pinned to the screen border near a marker
 *  4 BOSS CHARGE: boss-centred attack wind-up ring (white ring + red arc, no glyph)
 *  5 PORTAL ECHO: inner concentric ring of a bigger portal (no glyph)
 */
const RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;
  varying float vClear;

  const vec3 RED = vec3(1.0, 0.231, 0.188);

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

    vec3 col = vec3(0.0);   // premultiplied colour
    float alpha = 0.0;
    float dark = 0.0;       // premultiplied black backing (contrast)

    if (style < 0.5 || style > 3.5) {
      if (r > 1.0) discard;
      float overBoss = step(99.5, vClear);
      float count = vClear - overBoss * 100.0;
      float portal = style < 0.5 ? 1.0 : 0.0;
      float urgent = smoothstep(0.55, 1.0, progress);
      float blink = 0.78 + 0.22 * step(0.5, fract(uTime * mix(3.0, 11.0, urgent) + vSeed));
      float R = mix(0.86, 0.8, overBoss * portal);
      float outer = 1.0 - smoothstep(0.035, 0.065, abs(r - R));
      float keyline = (1.0 - smoothstep(0.018, 0.036, abs(r - (R + 0.085)))) + (1.0 - smoothstep(0.014, 0.03, abs(r - (R - 0.095))));
      float arcBand = 1.0 - smoothstep(0.025, 0.05, abs(r - R));
      float arc = step(a01, progress) * arcBand;
      float sector = step(a01, progress) * (1.0 - smoothstep(R - 0.14, R - 0.1, r));
      float closing = 1.0 - smoothstep(0.012, 0.035, abs(r - mix(R - 0.16, 0.14, progress)));
      float glyph = 0.0;
      float glyphEdge = 0.0;
      if (portal > 0.5) {
        // Bold "!" (bar + dot) with a dark stroke so it reads on anything
        float bar = sdBox(p - vec2(0.0, 0.15), vec2(0.08 - 0.03 * (0.15 - p.y), 0.27)) - 0.02;
        float dotD = length(p - vec2(0.0, -0.33)) - 0.09;
        float g = min(bar, dotD);
        glyph = 1.0 - smoothstep(-0.01, 0.015, g);
        glyphEdge = (1.0 - smoothstep(0.015, 0.075, g)) * (1.0 - glyph);
      }
      // merged arrivals: one pip per incoming enemy on the lower arc
      float pips = 0.0;
      if (count > 1.5) {
        for (int k = 0; k < ${MAX_PIPS}; k++) {
          float fk = float(k);
          if (fk < count) {
            float pa = 3.14159265 + (fk - (count - 1.0) * 0.5) * 0.36;
            vec2 pc = vec2(sin(pa), cos(pa)) * (R - 0.24);
            pips = max(pips, 1.0 - smoothstep(0.05, 0.075, length(p - pc)));
          }
        }
      }
      float ringWhite = outer * blink * 0.95 * (1.0 - arc * 0.6) + closing * 0.55 * (1.0 - glyph);
      float fillA = sector * (0.14 + 0.12 * urgent) * (1.0 - glyph) * (1.0 - glyphEdge) * (1.0 - pips) * portal;
      float arcA = arc * 0.95;
      // boss double outline: a second crisp white ring outside the keyline
      float bossRing = overBoss * portal * (1.0 - smoothstep(0.02, 0.04, abs(r - 0.955)));
      float glyphA = glyph * 0.98 + pips;
      // The marker wears the colour of what is arriving; a boss wind-up stays red
      vec3 accent = mix(RED, vColor, portal * (1.0 - overBoss));
      col = mix(vec3(1.0), accent, 0.8 * portal) * ringWhite + vec3(1.0) * (glyphA + bossRing) + accent * (fillA * 1.8 + arcA);
      alpha = ringWhite + fillA + arcA + glyphA + bossRing;
      float backing = (1.0 - smoothstep(R - 0.12, R - 0.06, r)) * (1.0 - glyph);
      dark = (keyline * 0.65 + backing * mix(0.25, 0.82, overBoss)) * portal + glyphEdge * 0.7
           + (1.0 - portal) * keyline * 0.3;
      col = min(col, vec3(1.0) * alpha);
    } else if (style < 1.5) {
      if (r > 1.0) discard;
      // AEGIS SHIELD BUBBLE: thin clean rim + faint fill + one sweeping glint
      float rim = 1.0 - smoothstep(0.018, 0.04, abs(r - 0.93));
      float inside = 1.0 - smoothstep(0.9, 0.95, r);
      float arcHi = pow(max(0.0, cos((a01 - fract(uTime * 0.4 + vSeed)) * 6.2831853)), 10.0) * (1.0 - smoothstep(0.03, 0.06, abs(r - 0.93)));
      alpha = clamp(rim * 0.62 + arcHi * 0.5 + inside * 0.035, 0.0, 1.0);
      col = mix(vColor, vec3(0.85, 0.9, 1.0), clamp(arcHi, 0.0, 1.0)) * alpha;
    } else if (style < 2.5) {
      if (r > 1.0) discard;
      // HIJACK SIPHON (amber): solid thin ring + inward pulses
      float ring = 1.0 - smoothstep(0.025, 0.05, abs(r - 0.86));
      float pulseR = 1.0 - fract(uTime * 1.6 + vSeed);
      float pulse = (1.0 - smoothstep(0.0, 0.04, abs(r - pulseR * 0.8))) * pulseR;
      alpha = clamp(ring * 0.85 + pulse * 0.5, 0.0, 1.0);
      col = mix(vColor, vec3(1.0), ring * 0.2) * alpha;
      dark = (1.0 - smoothstep(0.0, 0.04, abs(r - 0.86) - 0.05)) * (1.0 - ring) * 0.45;
    } else {
      // EDGE CHEVRON (local +y points into the arena): white lead chevron + red trailing chevron
      vec2 q = p;
      float bob = 0.06 * sin(uTime * 9.0 + vSeed * 4.0);
      float c1 = abs(q.y - 0.05 - bob + abs(q.x) * 0.95) - 0.13;
      float c2 = abs(q.y + 0.42 - bob * 0.6 + abs(q.x) * 0.95) - 0.1;
      float span = step(abs(q.x), 0.72);
      float d1 = max(c1, abs(q.x) - 0.72);
      float d2 = max(c2, abs(q.x) - 0.6);
      float ch1 = 1.0 - smoothstep(-0.01, 0.02, d1);
      float ch2 = (1.0 - smoothstep(-0.01, 0.02, d2)) * (1.0 - ch1);
      float edge = (1.0 - smoothstep(0.02, 0.08, min(d1, d2))) * (1.0 - clamp(ch1 + ch2, 0.0, 1.0));
      float blink = 0.7 + 0.3 * step(0.5, fract(uTime * 6.0 + vSeed));
      alpha = clamp(ch1 + ch2 * 0.85, 0.0, 1.0) * blink * span;
      col = (vec3(1.0) * ch1 + RED * ch2 * 0.85) * blink * span;
      dark = edge * 0.75 * span;
    }
    alpha = clamp(alpha, 0.0, 1.0);
    float outA = clamp(alpha + dark * (1.0 - alpha), 0.0, 1.0) * opacity;
    if (outA < 0.02) discard;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * opacity, outA);
  }
`;

/**
 * Lanes: boss dash-slam corridors (hostile) and the player's own dash slipstream (cyan).
 * Hostile lanes speak the beam warning language: dashed white rails + a red fill sweep from the
 * boss towards the target as the wind-up completes (vMeta.y = sweep progress), solid when live.
 * The cyan slipstream keeps its flowing chevrons (player identity only). Premultiplied "over".
 * vMeta = (opacity, hostileProgress | -1 for the player slipstream, length, width)
 */
const LANE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  const vec3 RED = vec3(1.0, 0.231, 0.188);

  void main() {
    float opacity = vMeta.x;
    float prog = vMeta.y;
    float len = max(1.0, vMeta.z);
    float halfW = max(0.05, vMeta.w * 0.5);
    float distY = abs(vUv.y - 0.5) * 2.0;
    float along = vUv.x * len;
    float d = distY * halfW;
    vec3 col;
    float alpha;
    float dark = 0.0;
    if (prog < -0.5) {
      // PLAYER DASH SLIPSTREAM (cyan identity): soft rails + flowing chevrons
      float rail = smoothstep(0.84, 0.96, distY) * (1.0 - smoothstep(0.96, 1.0, distY));
      float chevronPattern = fract(vUv.x * len * 0.65 - uTime * 4.5 - distY * 0.55);
      float chevron = smoothstep(0.45, 0.55, chevronPattern) * (1.0 - smoothstep(0.75, 0.85, chevronPattern));
      float body = (1.0 - smoothstep(0.0, 0.95, distY)) * (0.16 + 0.42 * chevron);
      alpha = clamp(rail * 1.15 + body, 0.0, 1.0);
      col = mix(vColor, vec3(1.0), clamp(rail * 0.55 + chevron * 0.3, 0.0, 1.0)) * alpha;
    } else {
      float live = step(0.999, prog);
      float front = prog * len;
      float swept = 1.0 - smoothstep(front - 0.08, front + 0.08, along);
      // same countdown grammar as a locked beam: thin dashed white rails ahead of the sweep,
      // thick solid red rails + translucent red fill behind it
      float railW = mix(0.03, 0.075, swept);
      float edgeD = abs(d - halfW * 0.92);
      float line = 1.0 - smoothstep(railW, railW + 0.035, edgeD);
      float key = (1.0 - smoothstep(railW + 0.035, railW + 0.1, edgeD)) * (1.0 - line);
      float dash = mix(step(0.42, fract(along * 0.85 - uTime * 2.4)), 1.0, max(live, swept));
      float inLane = 1.0 - smoothstep(halfW * 0.88, halfW * 0.92, d);
      float fillA = inLane * (swept * mix(0.2, 0.28, live) + (1.0 - swept) * 0.035);
      float frontA = (1.0 - smoothstep(0.0, 0.16, abs(along - front))) * inLane * (1.0 - live) * 0.9;
      float beat = 0.5 + 0.5 * sin(uTime * 14.0 + vSeed * 4.0);
      vec3 lineCol = mix(vec3(1.0), mix(RED, vec3(1.0), 0.2 * beat), swept);
      float lineA = line * dash * 0.92;
      float tail = smoothstep(0.0, 0.5, along) * (1.0 - smoothstep(len - 0.6, len, along));
      alpha = (lineA + fillA + frontA) * tail;
      col = (lineCol * lineA + RED * fillA + mix(RED, vec3(1.0), 0.5) * frontA) * tail;
      dark = key * dash * 0.45 * tail;
    }
    alpha = clamp(alpha, 0.0, 1.0);
    float outA = clamp(alpha + dark * (1.0 - alpha), 0.0, 1.0) * opacity;
    if (outA < 0.01) discard;
    gl_FragColor = vec4(min(col * opacity, vec3(outA)), outA);
  }
`;

const createInstancedQuad = (maxCount: number) => {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4));
  geo.setAttribute('aClear', new THREE.InstancedBufferAttribute(new Float32Array(maxCount), 1));
  return geo;
};

/** Premultiplied "over": warnings carry a dark contrast keyline under their colour. */
const PREMULTIPLIED_OVER = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;

const createTelegraphMaterial = (fragmentShader: string, depthTest = false) =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    // Beams pass UNDER enemy bodies (depth-tested at BEAM_Z): a laser never recolours or whites
    // out the silhouette it crosses, and the boss keeps its outline while firing.
    depthTest,
    side: THREE.DoubleSide,
    ...PREMULTIPLIED_OVER,
  });

// --- Ring styles ---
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
const SIPHON_LEGACY_HEX = PALETTE.HIJACK.LEGACY;
const WHITE_HEX = PALETTE.MONO.WHITE;
const SIPHON_PACKED = hexToPacked(SIPHON_HEX);
const SIPHON_LEGACY_PACKED = hexToPacked(SIPHON_LEGACY_HEX);
const SHIELD_PACKED = hexToPacked(SHIELD_HEX);

const isSiphonHex = (hex: string) => {
  const p = hexToPacked(hex);
  return p === SIPHON_PACKED || p === SIPHON_LEGACY_PACKED;
};

/** Cyan-ish hue (player identity: the dash slipstream). */
const isCyanHex = (hex: string) => {
  const p = hexToPacked(hex);
  const r = packedR(p);
  const g = packedG(p);
  const b = packedB(p);
  return b > 0.7 && g > 0.7 && r < 0.45;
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

/** Rotated square instance (local +y = (dirX, dirY)), `size` = full edge length. */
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

const flushInstancedBuffers = (mesh: THREE.InstancedMesh, count: number, withClear = false) => {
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

  if (withClear) {
    const clearAttr = mesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute;
    clearAttr.clearUpdateRanges();
    clearAttr.addUpdateRange(0, count);
    clearAttr.needsUpdate = true;
  }
};

/** Rendered quad width per beam phase (world units): warnings draw the whole lethal lane. */
const beamQuadWidth = (phase: 'locking' | 'locked' | 'firing', width: number) => {
  if (phase === 'firing') return Math.max(1.0, width) * 2.4;
  return (LETHAL_HALF_WIDTH + 0.3) * 2;
};

/**
 * Distance from (x, y) along the unit direction (dx, dy) until the ray leaves the [-hw,hw]x[-hh,hh]
 * rect (0 if it never enters it). Used so the countdown sweep spans the ON-SCREEN part of a lane.
 */
const rayExitDistance = (x: number, y: number, dx: number, dy: number, hw: number, hh: number) => {
  let tMin = 0;
  let tMax = 1e6;
  if (Math.abs(dx) > 1e-6) {
    const t1 = (-hw - x) / dx;
    const t2 = (hw - x) / dx;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (x < -hw || x > hw) return 0;
  if (Math.abs(dy) > 1e-6) {
    const t1 = (-hh - y) / dy;
    const t2 = (hh - y) / dy;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (y < -hh || y > hh) return 0;
  return tMax > tMin ? tMax : 0;
};

// --- Spawn-marker clustering scratch (zero allocation) ---
const clX = new Float32Array(MAX_RINGS);
const clY = new Float32Array(MAX_RINGS);
const clSumX = new Float32Array(MAX_RINGS);
const clSumY = new Float32Array(MAX_RINGS);
const clCount = new Float32Array(MAX_RINGS);
const clProgress = new Float32Array(MAX_RINGS);
const clOpacity = new Float32Array(MAX_RINGS);
const clRadius = new Float32Array(MAX_RINGS);
/** Colour of the enemy a marker announces; white once a cluster mixes types. */
const clColor: string[] = [];
const ringStyleScratch = new Int8Array(MAX_RINGS);
const tetherSiphonScratch = new Uint8Array(MAX_TETHERS);

export const TelegraphActor = () => {
  const beamRef = useRef<THREE.InstancedMesh>(null);
  const emitterRef = useRef<THREE.InstancedMesh>(null);
  const tetherRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const laneRef = useRef<THREE.InstancedMesh>(null);

  const pool = useMemo(
    () => ({
      beamGeo: createInstancedQuad(MAX_BEAMS),
      beamMat: createTelegraphMaterial(BEAM_FRAG, true),
      emitterGeo: createInstancedQuad(MAX_BEAMS),
      emitterMat: createTelegraphMaterial(EMITTER_FRAG),
      tetherGeo: createInstancedQuad(MAX_TETHERS),
      tetherMat: createTelegraphMaterial(TETHER_FRAG),
      ringGeo: createInstancedQuad(MAX_RINGS + MAX_EDGE_CHEVRONS),
      ringMat: createTelegraphMaterial(RING_FRAG),
      laneGeo: createInstancedQuad(MAX_LANES),
      laneMat: createTelegraphMaterial(LANE_FRAG),
    }),
    []
  );

  useEffect(() => {
    return () => {
      pool.beamGeo.dispose();
      pool.beamMat.dispose();
      pool.emitterGeo.dispose();
      pool.emitterMat.dispose();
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
    pool.emitterMat.uniforms.uTime.value = t;
    pool.tetherMat.uniforms.uTime.value = t;
    pool.ringMat.uniforms.uTime.value = t;
    pool.laneMat.uniforms.uTime.value = t;

    const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 : 20;
    const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 : 11.25;
    const screenH = ViewportHelper.screenSize.height > 2 ? ViewportHelper.screenSize.height : 900;
    const pxToWorld = (halfH * 2) / screenH;
    const bossOn = WorldFX.bossActive === 1;

    // 1. Beams (Splicer & Boss lasers): lanes first, firing beams on top, + emitter glyphs
    const beamMesh = beamRef.current;
    const emitterMesh = emitterRef.current;
    if (beamMesh && emitterMesh) {
      const beams = TelegraphBuffer.beams;
      const total = Math.min(beams.length, MAX_BEAMS);
      let count = 0;
      let emitters = 0;
      if (total > 0) {
        const im = beamMesh.instanceMatrix.array as Float32Array;
        const extras = (beamMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (beamMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const clears = (beamMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute).array as Float32Array;
        const eIm = emitterMesh.instanceMatrix.array as Float32Array;
        const eMetas = (emitterMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const bossClear = WorldFX.bossRadius * 1.04;

        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < total; i++) {
            const b = beams[i];
            const firing = b.phase === 'firing';
            if ((pass === 0) === firing) continue;
            const quadW = beamQuadWidth(b.phase, b.width);
            const z = BEAM_Z + (firing ? 0.06 : 0.04);
            const len = writeSegmentMatrix(im, count, b.x1, b.y1, b.x2, b.y2, quadW, z);
            const dirX = (b.x2 - b.x1) / len;
            const dirY = (b.y2 - b.y1) / len;

            // Beams fired from the boss centre emerge from its armour rim (silhouette never whites
            // out); with emitters already on the rim (contract 6) only a small clearance remains
            let clear = 0.35;
            if (bossOn) {
              const dx = b.x1 - WorldFX.bossX;
              const dy = b.y1 - WorldFX.bossY;
              if (dx * dx + dy * dy < 1.0) clear = bossClear;
            }
            clears[count] = clear;

            const visible = rayExitDistance(b.x1, b.y1, dirX, dirY, halfW, halfH);
            const e = count * 3;
            extras[e] = Math.max(clear + 2, Math.min(len, visible > 0 ? visible : len));
            extras[e + 1] = Math.max(LETHAL_HALF_WIDTH, firing ? b.width * 0.5 : LETHAL_HALF_WIDTH);
            extras[e + 2] = 0;

            const m = count * 4;
            // contract 6: opacity carries the phase progress for 'locking' / 'locked'
            metas[m] = Math.max(0, Math.min(1, b.opacity));
            metas[m + 1] = b.phase === 'locking' ? 0 : b.phase === 'locked' ? 1 : 2;
            metas[m + 2] = len;
            metas[m + 3] = quadW;
            count++;

            // Emitter glyph at the lane's root (on the boss rim for centre-anchored boss beams)
            if (emitters < MAX_BEAMS) {
              const ex = b.x1 + dirX * (clear > 0.5 ? clear : 0);
              const ey = b.y1 + dirY * (clear > 0.5 ? clear : 0);
              const size = firing ? EMITTER_SIZE * 1.2 : EMITTER_SIZE;
              writeOrientedMatrix(eIm, emitters, ex, ey, dirX, dirY, size * 2, TELEGRAPH_Z + 0.05);
              const em = emitters * 4;
              eMetas[em] = metas[m];
              eMetas[em + 1] = metas[m + 1];
              eMetas[em + 2] = size;
              eMetas[em + 3] = 0;
              emitters++;
            }
          }
        }
      }
      flushInstancedBuffers(beamMesh, count, true);
      flushInstancedBuffers(emitterMesh, emitters);
    }

    // 2. Tethers (Aegis Shield Links, Leech hijack drains, dash slipstream)
    const tethers = TelegraphBuffer.tethers;
    const tetherCount = Math.min(tethers.length, MAX_TETHERS);
    for (let i = 0; i < tetherCount; i++) tetherSiphonScratch[i] = isSiphonHex(tethers[i].color) ? 1 : 0;
    const tetherMesh = tetherRef.current;
    if (tetherMesh) {
      if (tetherCount > 0) {
        const im = tetherMesh.instanceMatrix.array as Float32Array;
        const colors = (tetherMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (tetherMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < tetherCount; i++) {
          const tr = tethers[i];
          // Hijack drains (amber) plug into a socket glyph drawn just past the panel anchor
          const socket = tetherSiphonScratch[i] === 1;
          const quadW = socket ? 1.0 : 0.36;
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
          // hijack = amber #FF9F1A whatever shade the logic passes; links keep their own hue
          writeHexRGB(socket ? SIPHON_HEX : tr.color, colors, i * 3);

          const m = i * 4;
          metas[m] = tr.opacity;
          metas[m + 1] = socket ? TETHER_STYLE_SOCKET : TETHER_STYLE_LINK;
          metas[m + 2] = Math.max(0.3, linkLen);
          metas[m + 3] = quadW;
        }
      }
      flushInstancedBuffers(tetherMesh, tetherCount);
    }

    // 3. Rings: spawn markers (clamped into the safe area, merged, white/red), shields, siphons,
    //    boss wind-up rings + border chevrons
    const ringMesh = ringRef.current;
    if (ringMesh) {
      const rings = TelegraphBuffer.rings;
      const ringCount = Math.min(rings.length, MAX_RINGS);
      let count = 0;
      if (ringCount > 0) {
        const im = ringMesh.instanceMatrix.array as Float32Array;
        const colors = (ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (ringMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const clears = (ringMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute).array as Float32Array;

        const safeTop = halfH - SAFE_TOP_PX * pxToWorld;
        const safeBottom = -halfH + SAFE_BOTTOM_PX * pxToWorld;
        const safeSide = halfW - SAFE_SIDE_PX * pxToWorld;

        // a) classify every ring (structure first: a ring on a tether endpoint belongs to that link)
        for (let i = 0; i < ringCount; i++) {
          const r = rings[i];
          let style = RING_STYLE_PORTAL;
          for (let k = 0; k < tetherCount; k++) {
            const tr = tethers[k];
            const siphon = tetherSiphonScratch[k] === 1;
            if (siphon && Math.abs(tr.x1 - r.x) + Math.abs(tr.y1 - r.y) < 0.02) {
              style = RING_STYLE_SIPHON;
              break;
            }
            if (!siphon && Math.abs(tr.x2 - r.x) + Math.abs(tr.y2 - r.y) < 0.02) {
              style = RING_STYLE_SHIELD;
              break;
            }
          }
          if (style === RING_STYLE_PORTAL) {
            const p = hexToPacked(r.color);
            if (p === SHIELD_PACKED) style = RING_STYLE_SHIELD;
            else if (p === SIPHON_PACKED || p === SIPHON_LEGACY_PACKED) style = RING_STYLE_SIPHON;
          }
          if (style === RING_STYLE_PORTAL && bossOn) {
            const bx = r.x - WorldFX.bossX;
            const by = r.y - WorldFX.bossY;
            if (bx * bx + by * by < 0.64) style = RING_STYLE_BOSS_CHARGE;
          }
          if (style === RING_STYLE_PORTAL && i > 0) {
            // Inner echo of the portal pushed just before it (boss spawn double ring)
            const prev = rings[i - 1];
            if (Math.abs(prev.x - r.x) + Math.abs(prev.y - r.y) < 0.01 && prev.radius > r.radius) style = RING_STYLE_ECHO;
          }
          ringStyleScratch[i] = style;
        }

        // b) non-portal rings draw where they are (a portal's inner echo follows its clamped portal)
        for (let i = 0; i < ringCount; i++) {
          const style = ringStyleScratch[i];
          if (style === RING_STYLE_PORTAL) continue;
          const r = rings[i];
          const drawR = style === RING_STYLE_SHIELD ? r.radius * 1.12 : r.radius;
          let x = r.x;
          let y = r.y;
          if (style === RING_STYLE_ECHO) {
            const parentR = rings[i - 1].radius * 1.18;
            x = Math.max(-safeSide + parentR, Math.min(safeSide - parentR, x));
            y = Math.max(safeBottom + parentR, Math.min(safeTop - parentR, y));
          }
          writeCircleMatrix(im, count, x, y, drawR, TELEGRAPH_Z);
          if (style === RING_STYLE_SHIELD || style === RING_STYLE_SIPHON) {
            writeHexRGB(style === RING_STYLE_SIPHON ? SIPHON_HEX : r.color, colors, count * 3);
          } else {
            writeHexRGB(WHITE_HEX, colors, count * 3);
          }
          const m = count * 4;
          metas[m] = r.opacity;
          metas[m + 1] = r.progress;
          metas[m + 2] = style;
          metas[m + 3] = drawR * 2;
          clears[count] = 1;
          count++;
        }

        // c) spawn markers: clamp each into the arena safe area, merge neighbours into one marker
        let clusters = 0;
        for (let i = 0; i < ringCount; i++) {
          if (ringStyleScratch[i] !== RING_STYLE_PORTAL) continue;
          const r = rings[i];
          const R = r.radius * 1.18;
          const x = Math.max(-safeSide + R, Math.min(safeSide - R, r.x));
          const y = Math.max(safeBottom + R, Math.min(safeTop - R, r.y));
          let merged = -1;
          for (let c = 0; c < clusters; c++) {
            const dx = clX[c] - x;
            const dy = clY[c] - y;
            // merge anything closer than ~1.5u, and anything whose drawn rings would overlap
            const reach = Math.max(MERGE_DIST, (clRadius[c] + R) * 0.95);
            if (dx * dx + dy * dy < reach * reach) {
              merged = c;
              break;
            }
          }
          if (merged < 0) {
            merged = clusters++;
            clSumX[merged] = 0;
            clSumY[merged] = 0;
            clCount[merged] = 0;
            clProgress[merged] = 0;
            clOpacity[merged] = 0;
            clRadius[merged] = R;
            clColor[merged] = r.color;
          } else if (clColor[merged] !== r.color) clColor[merged] = WHITE_HEX;
          clSumX[merged] += x;
          clSumY[merged] += y;
          clCount[merged] += 1;
          clX[merged] = clSumX[merged] / clCount[merged];
          clY[merged] = clSumY[merged] / clCount[merged];
          clProgress[merged] = Math.max(clProgress[merged], r.progress);
          clOpacity[merged] = Math.max(clOpacity[merged], r.opacity);
          clRadius[merged] = Math.max(clRadius[merged], R);
        }

        // Merging moves centroids: fold clusters that now overlap each other (small k, few passes)
        for (let pass = 0; pass < 3; pass++) {
          let folded = false;
          for (let i = 0; i < clusters; i++) {
            for (let j = i + 1; j < clusters; j++) {
              const dx = clX[i] - clX[j];
              const dy = clY[i] - clY[j];
              const reach = Math.max(MERGE_DIST, (clRadius[i] + clRadius[j]) * 0.95);
              if (dx * dx + dy * dy >= reach * reach) continue;
              clSumX[i] += clSumX[j];
              clSumY[i] += clSumY[j];
              clCount[i] += clCount[j];
              clX[i] = clSumX[i] / clCount[i];
              clY[i] = clSumY[i] / clCount[i];
              clProgress[i] = Math.max(clProgress[i], clProgress[j]);
              clOpacity[i] = Math.max(clOpacity[i], clOpacity[j]);
              clRadius[i] = Math.max(clRadius[i], clRadius[j]);
              if (clColor[i] !== clColor[j]) clColor[i] = WHITE_HEX;
              const last = clusters - 1;
              clX[j] = clX[last];
              clY[j] = clY[last];
              clSumX[j] = clSumX[last];
              clSumY[j] = clSumY[last];
              clCount[j] = clCount[last];
              clProgress[j] = clProgress[last];
              clOpacity[j] = clOpacity[last];
              clRadius[j] = clRadius[last];
              clColor[j] = clColor[last];
              clusters--;
              j--;
              folded = true;
            }
          }
          if (!folded) break;
        }

        let chevrons = 0;
        for (let c = 0; c < clusters; c++) {
          const R = clRadius[c];
          const n = clCount[c];
          // merged markers grow a touch so their pips have room
          const drawR = n > 1 ? R * 1.12 : R;
          const cx = Math.max(-safeSide + drawR, Math.min(safeSide - drawR, clX[c]));
          const cy = Math.max(safeBottom + drawR, Math.min(safeTop - drawR, clY[c]));
          let overBoss = 0;
          if (bossOn) {
            const bx = cx - WorldFX.bossX;
            const by = cy - WorldFX.bossY;
            const reach = WorldFX.bossRadius * 1.75 + drawR;
            if (bx * bx + by * by < reach * reach) overBoss = 1;
          }
          writeCircleMatrix(im, count, cx, cy, drawR, TELEGRAPH_Z + 0.01);
          writeHexRGB(clColor[c], colors, count * 3);
          let m = count * 4;
          metas[m] = Math.min(1, clOpacity[c] * 1.2);
          metas[m + 1] = clProgress[c];
          metas[m + 2] = RING_STYLE_PORTAL;
          metas[m + 3] = drawR * 2;
          clears[count] = Math.min(MAX_PIPS, n) + overBoss * 100;
          count++;

          // Border chevron: a marker in the outer 15% of the screen is flagged at the edge
          if (chevrons >= MAX_EDGE_CHEVRONS || count >= MAX_RINGS + MAX_EDGE_CHEVRONS) continue;
          const gapX = (halfW - Math.abs(cx)) / (halfW * 2);
          const gapY = (halfH - Math.abs(cy)) / (halfH * 2);
          if (gapX > EDGE_ZONE && gapY > EDGE_ZONE) continue;
          let chx: number;
          let chy: number;
          let dirX = 0;
          let dirY = 0;
          const half = CHEVRON_SIZE * 0.5;
          if (gapX <= gapY) {
            dirX = cx > 0 ? -1 : 1;
            chx = -dirX * (safeSide - half);
            chy = Math.max(safeBottom + half, Math.min(safeTop - half, cy));
          } else {
            dirY = cy > 0 ? -1 : 1;
            chy = cy > 0 ? safeTop - half : safeBottom + half;
            chx = Math.max(-safeSide + half, Math.min(safeSide - half, cx));
          }
          // A marker hugging the border would hide its own chevron: step the chevron inward past it
          const ox = chx - cx;
          const oy = chy - cy;
          const clearR = drawR + CHEVRON_SIZE * 0.55;
          if (ox * ox + oy * oy < clearR * clearR) {
            chx = cx + dirX * clearR;
            chy = cy + dirY * clearR;
          }
          writeOrientedMatrix(im, count, chx, chy, dirX, dirY, CHEVRON_SIZE, TELEGRAPH_Z + 0.03);
          writeHexRGB(WHITE_HEX, colors, count * 3);
          m = count * 4;
          metas[m] = Math.min(1, clOpacity[c] + 0.15);
          metas[m + 1] = clProgress[c];
          metas[m + 2] = RING_STYLE_EDGE_CHEVRON;
          metas[m + 3] = CHEVRON_SIZE;
          clears[count] = 1;
          count++;
          chevrons++;
        }
      }
      flushInstancedBuffers(ringMesh, count, true);
    }

    // 4. Boss dash-slam lanes (white rails + red sweep) / player dash slipstream (cyan)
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
          const player = isCyanHex(l.color);
          writeHexRGB(player ? l.color : WHITE_HEX, colors, i * 3);
          const m = i * 4;
          if (player) {
            metas[m] = l.opacity;
            metas[m + 1] = -1;
          } else {
            // wind-up opacity ramps 0.55 -> 1 (sweep progress); a live slam lane is >= ~0.94
            const prog = Math.max(0, Math.min(1, (l.opacity - 0.55) / 0.39));
            metas[m] = 1;
            metas[m + 1] = prog;
          }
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
      <instancedMesh ref={emitterRef} args={[pool.emitterGeo, pool.emitterMat, MAX_BEAMS]} frustumCulled={false} renderOrder={14} />
    </group>
  );
};
