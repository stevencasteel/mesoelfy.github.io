import { useEffect, useRef, useMemo, useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameContext } from '@/engine/state/GameContext';
import { AssetService } from '@/ui/sim/assets/AssetService';
import { ParticleSystem } from '@/engine/systems/ParticleSystem';
import { ParticleShape } from '@/engine/ecs/types';

const MAX_PARTICLES = 20000;
const COS_45 = Math.SQRT1_2;
const SIN_45 = Math.SQRT1_2;

const getZDepth = (index: number) => {
    const h = (index * 9301 + 49297) % 233280;
    const norm = h / 233280; 
    return (norm * 4.0) - 2.0; 
};

export const ParticleActor = () => {
  const { getSystem } = useGameContext();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => {
      const cloned = AssetService.get<THREE.BufferGeometry>('GEO_PARTICLE').clone();
      cloned.setAttribute('shapeID', new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES), 1));
      return cloned;
  }, []);
  const material = useMemo(() => AssetService.get<THREE.Material>('MAT_PARTICLE'), []);

  useEffect(() => {
      return () => {
          geometry.dispose();
      };
  }, [geometry]);

  useLayoutEffect(() => {
      if (meshRef.current && !meshRef.current.instanceColor) {
          meshRef.current.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
      }
  }, [geometry]);

  useFrame(() => {
    if (!meshRef.current) return;
    const sys = getSystem<ParticleSystem>('ParticleSystem');
    if (!sys) return;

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

        if (speedSq > 0.64) {
            // Moving particles align to velocity (Geometry Wars velocity-stretched neon sparks)
            const speed = Math.sqrt(speedSq);
            cos = vx / speed;
            sin = vy / speed;
            if (shape === ParticleShape.SQUARE) {
                scaleX = lifeFade * baseSize * Math.min(9.5, 1.45 + speed * 0.48);
                scaleY = lifeFade * baseSize * 0.42;
            } else {
                scaleX = lifeFade * baseSize * Math.min(4.5, 1.05 + speed * 0.22);
                scaleY = lifeFade * baseSize * 0.65;
            }
        } else {
            // Stationary / flash core particles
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
            const hotBoost = 1.0 + lifeScale * 0.35;
            icArray[cOffset] = sys.r[i] * hotBoost;
            icArray[cOffset + 1] = sys.g[i] * hotBoost;
            icArray[cOffset + 2] = sys.b[i] * hotBoost;
        }
        shapeArray[i] = shape;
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
    <instancedMesh ref={meshRef} args={[geometry, material, MAX_PARTICLES]} frustumCulled={false} />
  );
};
