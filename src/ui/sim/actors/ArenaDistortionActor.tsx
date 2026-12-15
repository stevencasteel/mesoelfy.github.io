import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { WorldFX, MAX_FLOOR_IMPULSES, IMPULSE_SLAM, IMPULSE_RESTORE } from '@/engine/graphics/WorldFX';
import { GameStream } from '@/engine/state/GameStream';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';

/**
 * ARENA DISTORTION LAYER (world reaction visible OVER the dashboard).
 *
 * The background warp grid is mostly hidden under the opaque glass panels, so explosions only
 * bent the floor in the side margins. This layer lives in the game canvas (which composites above
 * the panels) and draws faint additive grid lines that are INVISIBLE at rest: they light up only
 * inside the band of an active ripple / shockwave (displaced like a pressure wave) and inside the
 * boss's gravity well (lines sucked and twisted into the funnel). One instanced quad per active
 * WorldFX impulse + one for the well; low opacity and fast decay keep panel text legible.
 * Ages run on WorldFX.simTime, so ripples freeze together with the particles they accompany.
 */
const MAX_INSTANCES = MAX_FLOOR_IMPULSES + 1;
const LAYER_Z = -9; // behind enemy bodies, their halos and the beams
const GRID_CELL = 1.5; // world units (~60px at the default zoom)
const KIND_WELL = 3;

const VERT = /* glsl */ `
  attribute vec4 aImp;
  attribute vec3 aColor;
  varying vec2 vWorld;
  varying vec2 vRel;
  varying vec2 vCenter;
  varying vec4 vImp;
  varying vec3 vColor;
  void main() {
    vec4 world = instanceMatrix * vec4(position, 1.0);
    vWorld = world.xy;
    vCenter = instanceMatrix[3].xy;
    vRel = world.xy - vCenter;
    vImp = aImp;
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * world;
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vWorld;
  varying vec2 vRel;
  varying vec2 vCenter;
  varying vec4 vImp;
  varying vec3 vColor;

  float gridLines(vec2 coord) {
    vec2 c = coord / ${GRID_CELL.toFixed(2)};
    vec2 g = abs(fract(c - 0.5) - 0.5) / max(fwidth(c), vec2(1e-4));
    return 1.0 - min(min(g.x, g.y) / 1.4, 1.0);
  }

  void main() {
    float d = length(vRel);
    vec2 dir = d > 1e-3 ? vRel / d : vec2(0.0);
    float kind = vImp.w;
    float alpha;
    vec3 col;
    if (kind < 2.5) {
      // RIPPLE / SLAM / RESTORE: pressure-wave band that bends the grid as it passes
      float R = vImp.x;
      float w = max(0.3, vImp.y);
      float energy = vImp.z;
      float delta = d - R;
      if (abs(delta) > w * 3.2) discard;
      float crest = exp(-(delta * delta) / (w * w));
      float trough = exp(-((delta + w * 1.25) * (delta + w * 1.25)) / (w * w));
      vec2 p = vWorld - dir * (crest - 0.5 * trough) * w * 0.6;
      float lines = gridLines(p);
      float lead = exp(-(delta * delta) / (w * w * 0.05));
      float band = crest + trough * 0.4;
      // Round 4: ordinary kills must visibly bend the arena in a still (thin lines + a crisp
      // leading ring; low fill so panel text stays legible)
      alpha = (lines * band * 0.55 + lead * 0.2 + crest * 0.025) * energy;
      col = mix(vColor, vec3(1.0), clamp(lead * 0.6 + lines * crest * 0.35, 0.0, 1.0));
    } else {
      // GRAVITY WELL: grid sucked into the boss and twisted around it
      float Rw = max(1.0, vImp.x);
      float extent = vImp.y;
      float depth = vImp.z;
      float rr = d / Rw;
      float funnel = 1.0 / (1.0 + rr * rr);
      float swirl = depth * 1.1 * funnel * funnel;
      float cs = cos(swirl);
      float sn = sin(swirl);
      vec2 rel = vec2(cs * vRel.x - sn * vRel.y, sn * vRel.x + cs * vRel.y);
      vec2 p = vCenter + rel + dir * depth * Rw * 0.85 * funnel;
      float lines = gridLines(p);
      float edgeFade = 1.0 - smoothstep(extent * 0.55, extent, d);
      float glow = pow(funnel, 1.25);
      float rim = exp(-pow((d - Rw * 0.95) / (Rw * 0.16), 2.0));
      float throb = 0.8 + 0.2 * sin(uTime * 7.0 - d * 0.9);
      alpha = (lines * glow * (0.3 + 0.26 * depth) * throb + rim * 0.1 * depth) * edgeFade;
      col = mix(vColor, vec3(1.0, 0.9, 0.75), clamp(lines * glow * 0.45, 0.0, 1.0));
    }
    alpha = clamp(alpha, 0.0, 0.6);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const writeQuad = (im: Float32Array, i: number, x: number, y: number, size: number) => {
  const o = i * 16;
  im[o + 0] = size; im[o + 1] = 0; im[o + 2] = 0; im[o + 3] = 0;
  im[o + 4] = 0; im[o + 5] = size; im[o + 6] = 0; im[o + 7] = 0;
  im[o + 8] = 0; im[o + 9] = 0; im[o + 10] = 1; im[o + 11] = 0;
  im[o + 12] = x; im[o + 13] = y; im[o + 14] = LAYER_Z; im[o + 15] = 1;
};

export const ArenaDistortionActor = () => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const wellLevel = useRef(0);

  const pool = useMemo(() => {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.setAttribute('aImp', new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 4), 4));
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 3), 3));
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      ...GLOW_BLENDING,
    });
    return { geo, mat };
  }, []);

  useEffect(() => {
    return () => {
      pool.geo.dispose();
      pool.mat.dispose();
    };
  }, [pool]);

  useFrame(({ clock }, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    pool.mat.uniforms.uTime.value = clock.getElapsedTime();

    const im = mesh.instanceMatrix.array as Float32Array;
    const imp = (pool.geo.getAttribute('aImp') as THREE.InstancedBufferAttribute).array as Float32Array;
    const cols = (pool.geo.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
    const now = WorldFX.simTime;
    let n = 0;
    // A packed arena keeps the ripples but dims them so entities stay on top
    const crowdDim = 1 - 0.35 * Math.min(1, Math.max(0, (WorldFX.hostileCount - 10) / 45));

    for (let i = 0; i < MAX_FLOOR_IMPULSES; i++) {
      const age = now - WorldFX.impStart[i];
      const dur = WorldFX.impDuration[i];
      if (age < 0 || age >= dur) continue;
      const prog = age / dur;
      const kind = WorldFX.impKind[i];
      const eased = 1 - Math.pow(1 - prog, 2.2);
      const R = Math.max(0.4, eased * WorldFX.impRadius[i]);
      const w = (0.55 + eased * 1.5) * (kind === IMPULSE_RESTORE ? 1.8 : kind === IMPULSE_SLAM ? 1.35 : 1.0);
      const fadeIn = Math.min(1, prog * 10);
      const energy = Math.min(1.4, WorldFX.impStrength[i]) * fadeIn * Math.pow(1 - prog, 1.2) * (kind === IMPULSE_RESTORE ? 0.6 : 1.0) * crowdDim;
      if (energy < 0.01) continue;
      writeQuad(im, n, WorldFX.impX[i], WorldFX.impY[i], (R + w * 3.4) * 2);
      const m = n * 4;
      imp[m] = R;
      imp[m + 1] = w;
      imp[m + 2] = energy;
      imp[m + 3] = kind === IMPULSE_SLAM ? 1 : kind === IMPULSE_RESTORE ? 2 : 0;
      cols[n * 3] = WorldFX.impR[i];
      cols[n * 3 + 1] = WorldFX.impG[i];
      cols[n * 3 + 2] = WorldFX.impB[i];
      n++;
    }

    // Boss gravity well: deepens every phase; SYSTEM_MELTDOWN (phase 3) pulls hardest
    const bossAlive = WorldFX.bossActive === 1 && GameStream.get('BOSS_HP') > 0;
    const dt = Math.min(Math.max(delta, 0), 0.1);
    wellLevel.current += ((bossAlive ? 1 : 0) - wellLevel.current) * Math.min(1, dt * 4.0);
    if (wellLevel.current > 0.02 && WorldFX.bossActive === 1) {
      const phase = GameStream.get('BOSS_PHASE');
      const depth = (phase >= 3 ? 1.45 : phase >= 2 ? 0.95 : 0.65) * wellLevel.current;
      const Rw = Math.max(2.5, WorldFX.bossRadius * 1.85);
      const extent = Rw * 3.0;
      writeQuad(im, n, WorldFX.bossX, WorldFX.bossY, extent * 2);
      const m = n * 4;
      imp[m] = Rw;
      imp[m + 1] = extent;
      imp[m + 2] = depth;
      imp[m + 3] = KIND_WELL;
      cols[n * 3] = 1.0;
      cols[n * 3 + 1] = phase >= 3 ? 0.42 : 0.2;
      cols[n * 3 + 2] = phase >= 3 ? 0.1 : 0.07;
      n++;
    }

    mesh.count = n;
    if (n === 0) return;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, n * 16);
    mesh.instanceMatrix.needsUpdate = true;
    const impAttr = pool.geo.getAttribute('aImp') as THREE.InstancedBufferAttribute;
    impAttr.clearUpdateRanges();
    impAttr.addUpdateRange(0, n * 4);
    impAttr.needsUpdate = true;
    const colAttr = pool.geo.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    colAttr.clearUpdateRanges();
    colAttr.addUpdateRange(0, n * 3);
    colAttr.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[pool.geo, pool.mat, MAX_INSTANCES]}
      frustumCulled={false}
      renderOrder={-5}
    />
  );
};
