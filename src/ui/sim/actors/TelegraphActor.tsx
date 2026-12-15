import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { writeHexRGB } from '@/engine/graphics/ColorUtils';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_LANES = 16;

const TELEGRAPH_Z = 0.35;

// Lethal beam corridor half-width used by the AI hit tests (~0.7..0.85). Locked
// telegraph rails are drawn on this edge so the player reads the real hazard lane.
const LETHAL_HALF_WIDTH = 0.8;

const INSTANCED_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aMeta;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    vUv = uv;
    vColor = aColor;
    vMeta = aMeta;
    vSeed = fract(instanceMatrix[3].x * 0.1371 + instanceMatrix[3].y * 0.7193);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

/**
 * Beam contract (#2):
 *  0 'locking' -> thin, flickering, dashed low-opacity warning line
 *  1 'locked'  -> thin bright STEADY line + faint hazard corridor rails at lethal width
 *  2 'firing'  -> WIDE white-hot core with saturated colour body + glow falloff
 * vMeta = (opacity, phase, length, quadWidthWorld)
 */
const BEAM_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    float opacity = vMeta.x;
    float phase = vMeta.y;
    float len = max(1.0, vMeta.z);
    float halfW = max(0.01, vMeta.w * 0.5);
    float d = abs(vUv.y - 0.5) * 2.0 * halfW;   // world-unit distance from beam axis
    float along = vUv.x * len;                   // world-unit distance from emitter

    // Fade in right at the emitter and towards the far end so beams never hard-clip
    float ends = smoothstep(0.0, 0.6, along) * (1.0 - smoothstep(len - 2.0, len, along));
    vec3 hot = mix(vColor, vec3(1.0), 0.55);

    if (phase < 0.5) {
      // LOCKING: thin flickering dashed warning line
      float flicker = 0.35 + 0.65 * step(0.42, fract(uTime * 13.0 + vSeed * 7.0));
      float dash = step(0.38, fract(along * 0.85 - uTime * 3.2));
      float line = 1.0 - smoothstep(0.035, 0.075, d);
      float halo = exp(-d * d * 90.0) * 0.35;
      float alpha = (line * (0.25 + 0.75 * dash) + halo) * flicker * ends * opacity * 0.62;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(mix(vColor, hot, line), alpha);
    } else if (phase < 1.5) {
      // LOCKED: crisp steady bright line + hazard corridor rails on the lethal edge
      float line = 1.0 - smoothstep(0.05, 0.09, d);
      float halo = exp(-d * d * 40.0) * 0.55;
      float railD = abs(d - ${LETHAL_HALF_WIDTH.toFixed(2)});
      float rail = (1.0 - smoothstep(0.015, 0.04, railD)) * step(d, ${(LETHAL_HALF_WIDTH + 0.05).toFixed(2)});
      float tick = step(0.55, fract(along * 0.5 - uTime * 1.5));
      float fill = (1.0 - smoothstep(${(LETHAL_HALF_WIDTH - 0.1).toFixed(2)}, ${LETHAL_HALF_WIDTH.toFixed(2)}, d)) * 0.10;
      float alpha = clamp(line + halo + rail * (0.35 + 0.35 * tick) + fill, 0.0, 1.0) * ends * opacity;
      if (alpha < 0.01) discard;
      vec3 col = mix(vColor, vec3(1.0), clamp(line * 0.85 + halo * 0.25, 0.0, 1.0));
      gl_FragColor = vec4(col, alpha);
    } else {
      // FIRING: wide white-hot core, saturated hot body, colour glow falloff (never dark)
      float w = max(0.25, halfW / 1.2);             // nominal half-width of the lethal body
      float core = 1.0 - smoothstep(w * 0.30, w * 0.48, d);
      float body = 1.0 - smoothstep(w * 0.62, w * 0.95, d);
      float glow = exp(-pow(d / (w * 0.95), 2.0) * 1.4);
      float ripple = 0.86 + 0.14 * sin(along * 2.4 - uTime * 42.0);
      float surge = 0.92 + 0.08 * sin(uTime * 61.0 + vSeed * 9.0);
      vec3 col = mix(vColor, hot, body * 0.55);
      col = mix(col, vec3(1.0), core);
      float alpha = clamp(core + body * 0.92 * ripple + glow * 0.55, 0.0, 1.0) * ends * opacity * surge;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(col, alpha);
    }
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

const RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vMeta;
  varying float vSeed;

  void main() {
    float opacity = vMeta.x;
    float progress = clamp(vMeta.y, 0.0, 1.0);
    vec2 p = (vUv - 0.5) * 2.0;
    vec2 ap = abs(p);
    // Crisp octagonal metric for sharp sci-fi vector lock geometry
    float octR = max(max(ap.x, ap.y), (ap.x + ap.y) * 0.70710678);
    if (octR > 1.0) discard;

    float angle = atan(p.y, p.x);

    float segMask = smoothstep(-0.18, -0.05, cos(angle * 4.0 + uTime * 1.4));
    float outerRing = (1.0 - smoothstep(0.014, 0.036, abs(octR - 0.92))) * (0.35 + 0.65 * segMask);
    float innerBorder = (1.0 - smoothstep(0.01, 0.028, abs(octR - 0.80))) * 0.75;

    float diagDist = abs(ap.x - ap.y) * 0.70710678;
    float tickRadial = step(0.66, octR) * step(octR, 0.98);
    float cornerTicks = (1.0 - smoothstep(0.016, 0.036, diagDist)) * tickRadial;

    float lockRadius = mix(0.24, 0.84, progress);
    float lockRing = 1.0 - smoothstep(0.012, 0.03, abs(octR - lockRadius));

    float lineIntensity = clamp(outerRing + innerBorder + cornerTicks * 0.95 + lockRing * 1.1, 0.0, 1.0);
    float alpha = lineIntensity * opacity;
    if (alpha < 0.02) discard;

    vec3 col = mix(vColor, vec3(1.0), clamp(lockRing * 0.55 + cornerTicks * 0.35, 0.0, 1.0));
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
  return geo;
};

const createTelegraphMaterial = (fragmentShader: string) =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    ...GLOW_BLENDING,
  });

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
      beamMat: createTelegraphMaterial(BEAM_FRAG),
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

        for (let i = 0; i < count; i++) {
          const b = beams[i];
          const quadW = beamQuadWidth(b.phase, b.width);
          // Firing beams render above locking/locked telegraphs
          const z = TELEGRAPH_Z + (b.phase === 'firing' ? 0.06 : 0.04);
          const len = writeSegmentMatrix(im, i, b.x1, b.y1, b.x2, b.y2, quadW, z);
          writeHexRGB(b.color, colors, i * 3);

          const m = i * 4;
          metas[m] = b.opacity;
          metas[m + 1] = b.phase === 'locking' ? 0 : b.phase === 'locked' ? 1 : 2;
          metas[m + 2] = len;
          metas[m + 3] = quadW;
        }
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
          writeCircleMatrix(im, i, r.x, r.y, r.radius, TELEGRAPH_Z);
          writeHexRGB(r.color, colors, i * 3);

          const m = i * 4;
          metas[m] = r.opacity;
          metas[m + 1] = r.progress;
          metas[m + 2] = r.radius;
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
