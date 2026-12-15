import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { writeHexRGB } from '@/engine/graphics/ColorUtils';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { PALETTE } from '@/engine/config/Palette';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_LANES = 16;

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
 * Beam contract (#2) + Round 2 COLOR GRAMMAR. The renderer owns the warning language and
 * IGNORES the colour the logic passes, so every hostile laser reads the same way:
 *  0 'locking' -> thin DASHED flickering warning line, yellow-white #FFE45C
 *  1 'locked'  -> thin SOLID steady bright yellow-white line + faint hazard rails at lethal width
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

    vec3 col;
    float alpha;
    if (phase < 0.5) {
      // LOCKING: thin flickering DASHED warning line
      float flicker = 0.5 + 0.5 * step(0.35, fract(uTime * 11.0 + vSeed * 7.0));
      float dash = step(0.45, fract(along * 0.9 - uTime * 3.2));
      float line = 1.0 - smoothstep(0.03, 0.065, d);
      float halo = exp(-d * d * 110.0) * 0.35;
      alpha = (line * dash + halo * (0.35 + 0.65 * dash)) * flicker * ends * opacity * 0.8;
      col = mix(WARN_DASH, vec3(1.0), line * dash * 0.3);
    } else if (phase < 1.5) {
      // LOCKED: crisp steady SOLID line + hazard corridor rails on the lethal edge
      float line = 1.0 - smoothstep(0.045, 0.085, d);
      float halo = exp(-d * d * 45.0) * 0.45;
      float railD = abs(d - ${LETHAL_HALF_WIDTH.toFixed(2)});
      float rail = (1.0 - smoothstep(0.015, 0.04, railD)) * step(d, ${(LETHAL_HALF_WIDTH + 0.05).toFixed(2)});
      float tick = step(0.55, fract(along * 0.5 - uTime * 1.5));
      float fill = (1.0 - smoothstep(${(LETHAL_HALF_WIDTH - 0.1).toFixed(2)}, ${LETHAL_HALF_WIDTH.toFixed(2)}, d)) * 0.07;
      alpha = clamp(line + halo + rail * (0.3 + 0.3 * tick) + fill, 0.0, 1.0) * ends * opacity;
      col = mix(WARN_SOLID, vec3(1.0), clamp(line * 0.75, 0.0, 1.0));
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
      col = mix(LETHAL, LETHAL_HOT, (1.0 - smoothstep(w * 0.18, w * 0.5, d)) * 0.7);
      col = mix(col, vec3(1.0), clamp(core + muzzle * 0.6, 0.0, 1.0));
      alpha = clamp(core + body * mix(0.9, 0.72, far) * ripple + glow + muzzle * 0.6, 0.0, 1.0) * ends * opacity * surge;
    }
    if (alpha < 0.01) discard;
    // premultiplied (MAX blending)
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

/**
 * Tethers are NON-lethal links: a faint guide line carrying bright square
 * "data packets" that stream from (x1,y1) towards (x2,y2). No glow halo, so they
 * can never be mistaken for a firing beam.
 */
const TETHER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    float opacity = vMeta.x;
    float len = max(1.0, vMeta.z);
    float halfW = max(0.01, vMeta.w * 0.5);
    float d = abs(vUv.y - 0.5) * 2.0 * halfW;
    float along = vUv.x * len;

    float guide = (1.0 - smoothstep(0.018, 0.04, d)) * 0.38;
    float sideA = (1.0 - smoothstep(0.012, 0.03, abs(d - 0.15))) * 0.16;

    float period = 0.95;
    float s = fract((along - uTime * 6.5) / period + vSeed);
    float packetLen = 0.34 / period;
    float inPacket = step(s, packetLen);
    float packetEdge = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(packetLen - 0.04, packetLen, s));
    float packet = inPacket * packetEdge * (1.0 - smoothstep(0.075, 0.105, d));
    float lead = inPacket * smoothstep(packetLen * 0.55, packetLen, s) * (1.0 - smoothstep(0.03, 0.06, d));

    float ends = smoothstep(0.0, 0.35, along) * (1.0 - smoothstep(len - 0.35, len, along));
    float alpha = clamp(guide + sideA + packet * 0.95, 0.0, 1.0) * ends * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0), clamp(lead * 0.8 + guide * 0.2, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Telegraph rings by meaning (vMeta.z = style, chosen from the logic's colour):
 *  0 SPAWN / WARNING PORTAL: circular warning ring with a clockwise fill arc + closing inner ring
 *  1 AEGIS SHIELD: cobalt hex-shimmer bubble around a shielded ally (reads as "protected")
 *  2 HIJACK SIPHON: amber rotating dashed ring + inward pulses around a draining leech
 * (Round 1's octagonal reticles read as lock-on marks with no meaning; they are gone.)
 */
const RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
  }

  void main() {
    float opacity = vMeta.x;
    float progress = clamp(vMeta.y, 0.0, 1.0);
    float style = vMeta.z;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.x, p.y);
    if (ang < 0.0) ang += 6.2831853;
    float a01 = ang / 6.2831853;

    vec3 col = vColor;
    float alpha = 0.0;

    if (style < 0.5) {
      // SPAWN / WARNING PORTAL
      float outer = 1.0 - smoothstep(0.02, 0.05, abs(r - 0.9));
      float seg = step(0.18, fract(a01 * 12.0 - uTime * 0.6));
      float arc = step(a01, progress) * (1.0 - smoothstep(0.035, 0.075, abs(r - 0.78)));
      float closing = 1.0 - smoothstep(0.015, 0.04, abs(r - mix(0.72, 0.12, progress)));
      float core = (1.0 - smoothstep(0.0, 0.16 + 0.12 * progress, r)) * progress * 0.7;
      alpha = clamp(outer * (0.35 + 0.45 * seg) + arc * 0.95 + closing * 0.8 + core, 0.0, 1.0) * opacity;
      col = mix(vColor, vec3(1.0), clamp(arc * 0.35 + closing * 0.5 + core, 0.0, 1.0));
    } else if (style < 1.5) {
      // AEGIS SHIELD BUBBLE
      vec2 uv = p * 3.2 + vec2(0.0, uTime * 0.35);
      vec2 rr = vec2(1.0, 1.7320508);
      vec2 h = rr * 0.5;
      vec2 a = mod(uv, rr) - h;
      vec2 b = mod(uv - h, rr) - h;
      vec2 gv = dot(a, a) < dot(b, b) ? a : b;
      float hexEdge = smoothstep(0.40, 0.48, hexDist(gv));
      float rim = smoothstep(0.80, 0.95, r) * (1.0 - smoothstep(0.95, 1.0, r));
      float inside = 1.0 - smoothstep(0.9, 1.0, r);
      float shimmer = 0.6 + 0.4 * sin(uTime * 5.0 + vSeed * 6.0 + r * 6.0);
      float arcHi = pow(max(0.0, cos((a01 - fract(uTime * 0.4 + vSeed)) * 6.2831853)), 6.0) * rim;
      alpha = clamp(rim * 0.75 + hexEdge * inside * 0.22 * shimmer * smoothstep(0.35, 0.9, r) + arcHi * 0.6 + inside * 0.05, 0.0, 1.0) * opacity;
      col = mix(vColor, vec3(0.85, 0.9, 1.0), clamp(rim * 0.35 + arcHi, 0.0, 1.0));
    } else {
      // HIJACK SIPHON (amber)
      float dashes = step(0.5, fract(a01 * 10.0 + uTime * 1.2));
      float ring = (1.0 - smoothstep(0.03, 0.065, abs(r - 0.86))) * dashes;
      float pulseR = 1.0 - fract(uTime * 1.6 + vSeed);
      float pulse = (1.0 - smoothstep(0.0, 0.05, abs(r - pulseR * 0.8))) * pulseR;
      alpha = clamp(ring * 0.9 + pulse * 0.55, 0.0, 1.0) * opacity;
      col = mix(vColor, vec3(1.0), ring * 0.25);
    }
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col, alpha);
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

const createTelegraphMaterial = (fragmentShader: string, maxBlend = false) =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    // Beams pass UNDER enemy bodies (depth-tested at BEAM_Z): a laser never recolours or whites
    // out the silhouette it crosses, and the boss keeps its outline while firing.
    depthTest: maxBlend,
    side: THREE.DoubleSide,
    ...(maxBlend ? MAX_BLENDING : GLOW_BLENDING),
  });

// --- Colour-grammar enforcement for logic-supplied telegraph colours (zero allocation) ---
const RING_STYLE_PORTAL = 0;
const RING_STYLE_SHIELD = 1;
const RING_STYLE_SIPHON = 2;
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

/** Rendered quad width per beam phase (world units). */
const beamQuadWidth = (phase: 'locking' | 'locked' | 'firing', width: number) => {
  if (phase === 'locking') return Math.max(0.5, width);
  if (phase === 'locked') return (LETHAL_HALF_WIDTH + 0.12) * 2;
  return Math.max(1.0, width) * 2.4;
};

export const TelegraphActor = () => {
  const beamRef = useRef<THREE.InstancedMesh>(null);
  const tetherRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const laneRef = useRef<THREE.InstancedMesh>(null);

  const pool = useMemo(
    () => ({
      beamGeo: createInstancedQuad(MAX_BEAMS),
      beamMat: createTelegraphMaterial(BEAM_FRAG, true),
      tetherGeo: createInstancedQuad(MAX_TETHERS),
      tetherMat: createTelegraphMaterial(TETHER_FRAG),
      ringGeo: createInstancedQuad(MAX_RINGS),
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
          const quadW = 0.42;
          const len = writeSegmentMatrix(im, i, tr.x1, tr.y1, tr.x2, tr.y2, quadW, TELEGRAPH_Z + 0.02);
          writeHexRGB(tr.color, colors, i * 3);
          // (cyan stays: the player's own dash slipstream uses it)
          enforceTelegraphHue(colors, i * 3, SIPHON_HEX, false);

          const m = i * 4;
          metas[m] = tr.opacity;
          metas[m + 1] = 0;
          metas[m + 2] = len;
          metas[m + 3] = quadW;
        }
      }
      flushInstancedBuffers(tetherMesh, count);
    }

    // 3. Spawn Telegraph Rings
    const ringMesh = ringRef.current;
    if (ringMesh) {
      const rings = TelegraphBuffer.rings;
      const count = Math.min(rings.length, MAX_RINGS);
      if (count > 0) {
        const im = ringMesh.instanceMatrix.array as Float32Array;
        const colors = (ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (ringMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < count; i++) {
          const r = rings[i];
          const style = r.color === SHIELD_HEX ? RING_STYLE_SHIELD : r.color === SIPHON_HEX ? RING_STYLE_SIPHON : RING_STYLE_PORTAL;
          writeCircleMatrix(im, i, r.x, r.y, r.radius * (style === RING_STYLE_SHIELD ? 1.15 : 1), TELEGRAPH_Z);
          writeHexRGB(r.color, colors, i * 3);
          if (style === RING_STYLE_PORTAL) enforceTelegraphHue(colors, i * 3, PALETTE.WARNING.DASH, true);

          const m = i * 4;
          metas[m] = r.opacity;
          metas[m + 1] = r.progress;
          metas[m + 2] = style;
          metas[m + 3] = r.radius * 2;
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
      <instancedMesh ref={ringRef} args={[pool.ringGeo, pool.ringMat, MAX_RINGS]} frustumCulled={false} renderOrder={10} />
      <instancedMesh ref={laneRef} args={[pool.laneGeo, pool.laneMat, MAX_LANES]} frustumCulled={false} renderOrder={11} />
      <instancedMesh ref={tetherRef} args={[pool.tetherGeo, pool.tetherMat, MAX_TETHERS]} frustumCulled={false} renderOrder={12} />
      <instancedMesh ref={beamRef} args={[pool.beamGeo, pool.beamMat, MAX_BEAMS]} frustumCulled={false} renderOrder={13} />
    </group>
  );
};
