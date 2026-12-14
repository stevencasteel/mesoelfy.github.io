import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_LANES = 16;

const TELEGRAPH_Z = 0.08;
const tempColor = new THREE.Color();

const INSTANCED_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec3 aMeta;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vMeta;

  void main() {
    vUv = uv;
    vColor = aColor;
    vMeta = aMeta;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const BEAM_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vMeta;

  void main() {
    float opacity = vMeta.x;
    float phase = vMeta.y;
    float len = max(1.0, vMeta.z);
    float distY = abs(vUv.y - 0.5) * 2.0;

    if (phase < 0.5) {
      // LOCKING: scrolling dashed sniper laser
      float dash = step(0.42, fract(vUv.x * len * 1.15 - uTime * 5.5));
      float core = 1.0 - smoothstep(0.15, 1.0, distY);
      float alpha = core * (0.28 + 0.72 * dash) * opacity;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(vColor * 1.4, alpha);
    } else if (phase < 1.5) {
      // LOCKED: frozen danger corridor with bright rails
      float rail = smoothstep(0.68, 0.95, distY) * (1.0 - smoothstep(0.95, 1.0, distY));
      float fill = (1.0 - smoothstep(0.0, 0.9, distY)) * (0.35 + 0.25 * sin(uTime * 28.0));
      float pulse = 0.78 + 0.22 * sin(vUv.x * len * 0.8 - uTime * 14.0);
      float alpha = clamp((rail * 1.15 + fill) * pulse, 0.0, 1.0) * opacity;
      if (alpha < 0.01) discard;
      vec3 col = mix(vColor, vec3(1.0), rail * 0.65);
      gl_FragColor = vec4(col * 1.6, alpha);
    } else {
      // FIRING: blinding white-hot core with magenta plasma bloom
      float core = 1.0 - smoothstep(0.0, 0.42, distY);
      float halo = 1.0 - smoothstep(0.15, 1.0, distY);
      vec3 col = mix(vColor * 1.8, vec3(1.0, 1.0, 1.0) * 2.2, core);
      float alpha = halo * opacity;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(col, alpha);
    }
  }
`;

const TETHER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vMeta;

  void main() {
    float opacity = vMeta.x;
    float len = max(1.0, vMeta.z);
    float distY = abs(vUv.y - 0.5) * 2.0;

    float core = 1.0 - smoothstep(0.0, 0.45, distY);
    float halo = 1.0 - smoothstep(0.15, 1.0, distY);
    float flow = 0.62 + 0.38 * sin(vUv.x * len * 3.5 - uTime * 12.0);
    float alpha = halo * flow * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor * 1.35, vec3(1.0), core * 0.65);
    gl_FragColor = vec4(col, alpha);
  }
`;

const RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vMeta;

  void main() {
    float opacity = vMeta.x;
    float progress = clamp(vMeta.y, 0.0, 1.0);
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float angle = atan(p.y, p.x);
    float ticks = 0.72 + 0.28 * step(0.0, sin(angle * 8.0 + uTime * 3.0));

    // Outer perimeter ring
    float outer = (1.0 - smoothstep(0.0, 0.08, abs(r - 0.92))) * ticks;
    // Converging inner ring showing spawn countdown
    float innerRadius = mix(0.12, 0.92, progress);
    float inner = 1.0 - smoothstep(0.0, 0.075, abs(r - innerRadius));
    // Soft translucent interior fill
    float fill = (1.0 - smoothstep(0.0, 0.92, r)) * (0.14 + 0.22 * progress);

    float alpha = clamp(outer * 0.95 + inner * 0.85 + fill, 0.0, 1.0) * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0), inner * 0.5);
    gl_FragColor = vec4(col * 1.45, alpha);
  }
`;

const LANE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec3 vMeta;

  void main() {
    float opacity = vMeta.x;
    float len = max(1.0, vMeta.z);
    float distY = abs(vUv.y - 0.5) * 2.0;

    // Glowing boundary rails
    float rail = smoothstep(0.84, 0.96, distY) * (1.0 - smoothstep(0.96, 1.0, distY));
    // Forward-scrolling hazard chevrons pointing along the dash lane
    float chevronPattern = fract(vUv.x * len * 0.65 - uTime * 4.5 - distY * 0.55);
    float chevron = smoothstep(0.45, 0.55, chevronPattern) * (1.0 - smoothstep(0.75, 0.85, chevronPattern));
    float body = (1.0 - smoothstep(0.0, 0.95, distY)) * (0.18 + 0.45 * chevron);

    float alpha = clamp(rail * 1.15 + body, 0.0, 1.0) * opacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vColor * 1.35, vec3(1.0, 0.9, 0.45), rail * 0.7 + chevron * 0.35);
    gl_FragColor = vec4(col, alpha);
  }
`;

const createInstancedQuad = (maxCount: number, sizeX = 1, sizeY = 1) => {
  const geo = new THREE.PlaneGeometry(sizeX, sizeY);
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3));
  return geo;
};

const createTelegraphMaterial = (fragmentShader: string) =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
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
  metaAttr.addUpdateRange(0, count * 3);
  metaAttr.needsUpdate = true;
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
          const len = writeSegmentMatrix(im, i, b.x1, b.y1, b.x2, b.y2, b.width, TELEGRAPH_Z + 0.04);
          tempColor.set(b.color);
          const c = i * 3;
          colors[c] = tempColor.r;
          colors[c + 1] = tempColor.g;
          colors[c + 2] = tempColor.b;

          metas[c] = b.opacity;
          metas[c + 1] = b.phase === 'locking' ? 0 : b.phase === 'locked' ? 1 : 2;
          metas[c + 2] = len;
        }
      }
      flushInstancedBuffers(beamMesh, count);
    }

    // 2. Tethers (Aegis Shield Links & Leech Siphons)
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
          const len = writeSegmentMatrix(im, i, tr.x1, tr.y1, tr.x2, tr.y2, 0.24, TELEGRAPH_Z + 0.02);
          tempColor.set(tr.color);
          const c = i * 3;
          colors[c] = tempColor.r;
          colors[c + 1] = tempColor.g;
          colors[c + 2] = tempColor.b;

          metas[c] = tr.opacity;
          metas[c + 1] = 0;
          metas[c + 2] = len;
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
          tempColor.set(r.color);
          const c = i * 3;
          colors[c] = tempColor.r;
          colors[c + 1] = tempColor.g;
          colors[c + 2] = tempColor.b;

          metas[c] = r.opacity;
          metas[c + 1] = r.progress;
          metas[c + 2] = r.radius;
        }
      }
      flushInstancedBuffers(ringMesh, count);
    }

    // 4. Boss Dash Slam Lanes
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
          tempColor.set(l.color);
          const c = i * 3;
          colors[c] = tempColor.r;
          colors[c + 1] = tempColor.g;
          colors[c + 2] = tempColor.b;

          metas[c] = l.opacity;
          metas[c + 1] = 0;
          metas[c + 2] = len;
        }
      }
      flushInstancedBuffers(laneMesh, count);
    }
  });

  return (
    <group name="telegraph_actor">
      <instancedMesh ref={ringRef} args={[pool.ringGeo, pool.ringMat, MAX_RINGS]} frustumCulled={false} />
      <instancedMesh ref={laneRef} args={[pool.laneGeo, pool.laneMat, MAX_LANES]} frustumCulled={false} />
      <instancedMesh ref={tetherRef} args={[pool.tetherGeo, pool.tetherMat, MAX_TETHERS]} frustumCulled={false} />
      <instancedMesh ref={beamRef} args={[pool.beamGeo, pool.beamMat, MAX_BEAMS]} frustumCulled={false} />
    </group>
  );
};
