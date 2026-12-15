import { useEffect, useRef, useMemo, useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameContext } from '@/engine/state/GameContext';
import { AssetService } from '@/ui/sim/assets/AssetService';
import {
  ParticleSystem,
  MAX_FLASH_RINGS,
  PARTICLE_SHAPE_SHARD,
  PARTICLE_SHAPE_EMBER,
  PARTICLE_SHAPE_FLARE,
} from '@/engine/systems/ParticleSystem';
import { ParticleShape } from '@/engine/ecs/types';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';
import { WorldFX } from '@/engine/graphics/WorldFX';

const MAX_PARTICLES = 20000;
const COS_45 = Math.SQRT1_2;
const SIN_45 = Math.SQRT1_2;
const RING_Z = 0.6;

const getZDepth = (index: number) => {
    const h = (index * 9301 + 49297) % 233280;
    const norm = h / 233280;
    return (norm * 4.0) - 2.0;
};

const getSpinSeed = (index: number) => {
    const h = (index * 7919 + 104729) % 65521;
    return (h / 65521) * 2 - 1; // -1..1
};

const RING_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aRing;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vRing;
  varying vec2 vWorldXY;
  void main() {
    vUv = uv;
    vColor = aColor;
    vRing = aRing;
    vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldXY = world.xy;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

// aRing = (progress 0..1, unused, thickness fraction, style: 0 flash, 1 shock, 2 nova, 3 chroma)
const RING_FRAG = /* glsl */ `
  uniform vec3 uPlayer; // (x, y, active): flash discs / rings never white-out the ship
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vRing;
  varying vec2 vWorldXY;

  void main() {
    float p = clamp(vRing.x, 0.0, 1.0);
    float thick = max(0.01, vRing.z);
    float style = vRing.w;
    vec2 q = (vUv - 0.5) * 2.0 * (1.0 + thick);
    float r = length(q);

    float e = 1.0 - pow(1.0 - p, 3.0);
    float R = mix(0.06, 1.0, e);
    float fade = pow(1.0 - p, 1.5);
    float band = thick * (1.0 + p * 0.6);
    float ring = 1.0 - smoothstep(0.0, band, abs(r - R));
    float lead = 1.0 - smoothstep(0.0, band * 0.35, abs(r - R));

    float alpha;
    vec3 col;
    if (style < 0.5) {
      // FLASH: crisp ring + brief filled flash disc
      float disc = (1.0 - smoothstep(R * 0.55, R, r)) * (1.0 - smoothstep(0.0, 0.3, p)) * 0.6;
      alpha = (ring * 0.85 + lead * 0.5) * fade + disc;
      col = mix(vColor, vec3(1.0), clamp(lead * 0.6 + disc * 1.2, 0.0, 1.0));
    } else if (style < 1.5) {
      // SHOCK: thick band with trailing inner gradient + white leading edge
      float inside = step(r, R);
      // keep it a ring: a light inner trail only (no full-screen colour wash)
      float trail = smoothstep(R - band * 3.0, R, r) * inside * 0.28;
      alpha = (ring * 0.8 + trail + lead * 0.5) * fade;
      col = mix(vColor, vec3(1.0), clamp(lead * 0.75, 0.0, 1.0));
    } else if (style > 2.5) {
      // CHROMA: chromatic-aberration flash ring (boss phase change): R / G / B bands split
      // radially around a white-hot leading edge + a brief full white flash disc
      float split = band * 1.35 + 0.02;
      float rr = 1.0 - smoothstep(0.0, band, abs(r - R - split));
      float rg = 1.0 - smoothstep(0.0, band, abs(r - R));
      float rb = 1.0 - smoothstep(0.0, band, abs(r - R + split));
      // warm-to-cold split (red / white / pale ice-blue): reads as an RGB tear while staying out
      // of the pink-magenta (enemy bullets) and yellow (mitosis only) ranges
      vec3 chroma = vec3(1.0, 0.18, 0.06) * rr + vec3(0.95, 0.95, 1.0) * rg + vec3(0.55, 0.72, 1.0) * rb;
      float disc = (1.0 - smoothstep(R * 0.6, R, r)) * (1.0 - smoothstep(0.0, 0.22, p)) * 0.55;
      alpha = clamp(max(max(rr, rg), rb) * fade + disc, 0.0, 1.0);
      col = clamp(chroma * 1.2 + vec3(disc * 1.5), 0.0, 1.0);

    } else {
      // NOVA: double ring + radial spokes + strong early flash
      float R2 = R * 0.74;
      float ring2 = 1.0 - smoothstep(0.0, band * 0.7, abs(r - R2));
      float insideR = 1.0 - smoothstep(R * 0.92, R, r);
      float flash = insideR * (1.0 - smoothstep(0.0, 0.26, p)) * 0.5;
      float ang = atan(q.y, q.x);
      float spokes = pow(abs(cos(ang * 6.0 + p * 1.5)), 28.0) * insideR * smoothstep(R * 0.2, R * 0.9, r) * 0.55 * fade;
      alpha = (ring + ring2 * 0.6 + lead * 0.6) * fade + flash + spokes;
      col = mix(vColor, vec3(1.0), clamp(lead * 0.8 + flash + spokes, 0.0, 1.0));
    }
    // Bloom cap within ~60px of the ship (Round 4): rings pass around it, never over it
    float nearShip = uPlayer.z * (1.0 - smoothstep(0.85, 1.9, length(vWorldXY - uPlayer.xy)));
    alpha = clamp(alpha, 0.0, 1.0) * (1.0 - nearShip * 0.85);
    col = mix(col, vColor, nearShip * 0.6);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export const ParticleActor = () => {
  const { getSystem } = useGameContext();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const ringMeshRef = useRef<THREE.InstancedMesh>(null);

  const geometry = useMemo(() => {
      const cloned = AssetService.get<THREE.BufferGeometry>('GEO_PARTICLE').clone();
      cloned.setAttribute('shapeID', new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES), 1));
      return cloned;
  }, []);
  const material = useMemo(() => AssetService.get<THREE.Material>('MAT_PARTICLE'), []);

  const ring = useMemo(() => {
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLASH_RINGS * 3), 3));
      geo.setAttribute('aRing', new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLASH_RINGS * 4), 4));
      const mat = new THREE.ShaderMaterial({
          vertexShader: RING_VERT,
          fragmentShader: RING_FRAG,
          uniforms: { uPlayer: { value: new THREE.Vector3(0, 0, 0) } },
          transparent: true,
          depthWrite: false,
          depthTest: false,
          ...GLOW_BLENDING,
      });
      return { geo, mat };
  }, []);

  useEffect(() => {
      return () => {
          geometry.dispose();
          ring.geo.dispose();
          ring.mat.dispose();
      };
  }, [geometry, ring]);

  useLayoutEffect(() => {
      if (meshRef.current && !meshRef.current.instanceColor) {
          meshRef.current.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
      }
  }, [geometry]);

  useFrame(() => {
    const sys = getSystem<ParticleSystem>('ParticleSystem');
    if (!sys) return;

    // Ship position for the bloom cap (particles + flash rings)
    (ring.mat.uniforms.uPlayer.value as THREE.Vector3).set(WorldFX.playerX, WorldFX.playerY, WorldFX.playerActive);
    const pmat = material as THREE.ShaderMaterial;
    if (pmat.uniforms && pmat.uniforms.uPlayer) {
      (pmat.uniforms.uPlayer.value as THREE.Vector3).set(WorldFX.playerX, WorldFX.playerY, WorldFX.playerActive);
    }

    // --- FLASH RINGS ---
    const ringMesh = ringMeshRef.current;
    if (ringMesh) {
        const rc = Math.min(sys.ringCount, MAX_FLASH_RINGS);
        let visible = 0;
        if (rc > 0) {
            const im = ringMesh.instanceMatrix.array as Float32Array;
            const colors = (ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
            const metas = (ringMesh.geometry.getAttribute('aRing') as THREE.InstancedBufferAttribute).array as Float32Array;
            for (let i = 0; i < rc; i++) {
                if (sys.ringDelay[i] > 0) continue;
                const maxLife = Math.max(0.0001, sys.ringMaxLife[i]);
                const progress = 1 - Math.max(0, sys.ringLife[i]) / maxLife;
                const thick = sys.ringThickness[i];
                const d = sys.ringRadius[i] * 2 * (1 + thick);
                const o = visible * 16;
                im[o + 0] = d; im[o + 1] = 0; im[o + 2] = 0; im[o + 3] = 0;
                im[o + 4] = 0; im[o + 5] = d; im[o + 6] = 0; im[o + 7] = 0;
                im[o + 8] = 0; im[o + 9] = 0; im[o + 10] = 1; im[o + 11] = 0;
                im[o + 12] = sys.ringX[i]; im[o + 13] = sys.ringY[i]; im[o + 14] = RING_Z; im[o + 15] = 1;
                const c = visible * 3;
                colors[c] = sys.ringR[i];
                colors[c + 1] = sys.ringG[i];
                colors[c + 2] = sys.ringB[i];
                const m = visible * 4;
                metas[m] = progress;
                metas[m + 1] = 0;
                metas[m + 2] = thick;
                metas[m + 3] = sys.ringStyle[i];
                visible++;
            }
        }
        ringMesh.count = visible;
        if (visible > 0) {
            ringMesh.instanceMatrix.clearUpdateRanges();
            ringMesh.instanceMatrix.addUpdateRange(0, visible * 16);
            ringMesh.instanceMatrix.needsUpdate = true;
            const cAttr = ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
            cAttr.clearUpdateRanges();
            cAttr.addUpdateRange(0, visible * 3);
            cAttr.needsUpdate = true;
            const mAttr = ringMesh.geometry.getAttribute('aRing') as THREE.InstancedBufferAttribute;
            mAttr.clearUpdateRanges();
            mAttr.addUpdateRange(0, visible * 4);
            mAttr.needsUpdate = true;
        }
    }

    // --- PARTICLES ---
    if (!meshRef.current) return;
    const count = Math.min(sys.count, MAX_PARTICLES);
    if (count === 0) { meshRef.current.count = 0; return; }

    const shapeAttr = meshRef.current.geometry.getAttribute('shapeID') as THREE.InstancedBufferAttribute;
    if (!shapeAttr) return;

    const imArray = meshRef.current.instanceMatrix.array as Float32Array;
    const icArray = meshRef.current.instanceColor?.array as Float32Array | undefined;
    const shapeArray = shapeAttr.array as Float32Array;

    for (let i = 0; i < count; i++) {
        const x = sys.x[i]; const y = sys.y[i]; const vx = sys.vx[i]; const vy = sys.vy[i];
        const life = sys.life[i]; const maxLife = sys.maxLife[i];
        const baseSize = sys.size[i]; const shape = sys.shape[i];

        const zDepth = getZDepth(i);
        const speedSq = vx * vx + vy * vy;
        const lifeScale = Math.max(0, Math.min(1, life / Math.max(0.0001, maxLife)));
        const lifeFade = Math.pow(lifeScale, 0.62);

        let cos = 1;
        let sin = 0;
        let scaleX: number;
        let scaleY: number;

        if (shape === PARTICLE_SHAPE_SHARD) {
            // Debris spark LINE (never a solid triangle): thin streak along its flight that
            // shortens as it cools; slow pieces tumble so they still read as lines
            if (speedSq > 0.0025) {
                const speed = Math.sqrt(speedSq);
                cos = vx / speed;
                sin = vy / speed;
                scaleX = baseSize * Math.min(3.6, 2.0 + speed * 0.08) * (0.35 + 0.65 * lifeScale);
            } else {
                const seed = getSpinSeed(i);
                const angle = seed * 6.283 + (maxLife - life) * (3.0 + 5.0 * seed);
                cos = Math.cos(angle);
                sin = Math.sin(angle);
                scaleX = baseSize * 1.8 * (0.35 + 0.65 * lifeScale);
            }
            scaleY = baseSize * 0.34;
        } else if (shape === PARTICLE_SHAPE_EMBER) {
            scaleX = baseSize * 0.8 * (0.3 + 0.7 * Math.sqrt(lifeScale));
            scaleY = scaleX;
        } else if (shape === PARTICLE_SHAPE_FLARE) {
            // Muzzle flare: oriented along its (tiny) velocity, pops big then shrinks fast
            if (speedSq > 1e-6) {
                const speed = Math.sqrt(speedSq);
                cos = vx / speed;
                sin = vy / speed;
            }
            scaleX = baseSize * (0.45 + 0.75 * lifeScale) * 1.6;
            scaleY = baseSize * (0.45 + 0.75 * lifeScale);
        } else if (speedSq > 0.64) {
            // Velocity-aligned sparks: short neon streaks (deliberately shorter than player bolts)
            const speed = Math.sqrt(speedSq);
            cos = vx / speed;
            sin = vy / speed;
            if (shape === ParticleShape.SQUARE) {
                scaleX = lifeFade * baseSize * Math.min(4.2, 1.3 + speed * 0.14);
                scaleY = lifeFade * baseSize * 0.42;
            } else {
                scaleX = lifeFade * baseSize * Math.min(2.2, 1.0 + speed * 0.08);
                scaleY = lifeFade * baseSize * 0.85;
            }
        } else {
            if (shape === ParticleShape.SQUARE) {
                cos = COS_45;
                sin = SIN_45;
            }
            scaleX = lifeFade * baseSize * 1.1;
            scaleY = scaleX;
        }

        const mOffset = i * 16;
        imArray[mOffset + 0] = cos * scaleX;
        imArray[mOffset + 1] = sin * scaleX;
        imArray[mOffset + 2] = 0;
        imArray[mOffset + 3] = 0;

        imArray[mOffset + 4] = -sin * scaleY;
        imArray[mOffset + 5] = cos * scaleY;
        imArray[mOffset + 6] = 0;
        imArray[mOffset + 7] = 0;

        imArray[mOffset + 8] = 0;
        imArray[mOffset + 9] = 0;
        imArray[mOffset + 10] = 1;
        imArray[mOffset + 11] = 0;

        imArray[mOffset + 12] = x;
        imArray[mOffset + 13] = y;
        imArray[mOffset + 14] = zDepth;
        imArray[mOffset + 15] = 1;

        if (icArray) {
            const cOffset = i * 3;
            icArray[cOffset] = sys.r[i];
            icArray[cOffset + 1] = sys.g[i];
            icArray[cOffset + 2] = sys.b[i];
        }
        // Integer part = shape, fractional part = remaining life (read by the particle shader)
        shapeArray[i] = shape + lifeScale * 0.998;
    }

    meshRef.current.count = count;

    meshRef.current.instanceMatrix.clearUpdateRanges();
    meshRef.current.instanceMatrix.addUpdateRange(0, count * 16);
    meshRef.current.instanceMatrix.needsUpdate = true;

    if (meshRef.current.instanceColor) {
        meshRef.current.instanceColor.clearUpdateRanges();
        meshRef.current.instanceColor.addUpdateRange(0, count * 3);
        meshRef.current.instanceColor.needsUpdate = true;
    }

    shapeAttr.clearUpdateRanges();
    shapeAttr.addUpdateRange(0, count);
    shapeAttr.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={meshRef} args={[geometry, material, MAX_PARTICLES]} frustumCulled={false} renderOrder={38} />
      <instancedMesh ref={ringMeshRef} args={[ring.geo, ring.mat, MAX_FLASH_RINGS]} frustumCulled={false} renderOrder={39} />
    </>
  );
};
