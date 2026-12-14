import { useEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MaterialFactory } from '@/engine/graphics/MaterialFactory';
import { ShaderLib } from '@/engine/graphics/ShaderLib';
import { Uniforms } from '@/engine/graphics/Uniforms';
import { PALETTE } from '@/engine/config/Palette';

interface Props {
    intensity?: number;
    intensityRef?: React.RefObject<number>;
    detail: number;
}

export const SpitterPrototype = ({ intensity = 0.5, intensityRef, detail = 1 }: Props) => {
  const meshRef = useRef<THREE.Mesh>(null);
  
  // Dynamically regenerate based on slider
  const geometry = useMemo(() => new THREE.IcosahedronGeometry(1, detail), [detail]);

  useEffect(() => {
      return () => {
          geometry.dispose();
      };
  }, [geometry]);

  const material = useMemo(() => {
      return MaterialFactory.create('MAT_SPITTER_PROTO', {
          ...ShaderLib.presets.spitter_proto,
          transparent: false,
          side: THREE.FrontSide,
          uniforms: {
              [Uniforms.COLOR]: { value: new THREE.Color(PALETTE.PURPLE.PRIMARY) },
              [Uniforms.INTENSITY]: { value: 0.5 },
              [Uniforms.SPEED]: { value: 2.0 }
          }
      });
  }, []);

  useFrame((state, delta) => {
      if (!meshRef.current) return;
      MaterialFactory.updateUniforms(state.clock.elapsedTime);
      
      const frameScale = Math.min(delta, 0.1) * 60;
      meshRef.current.rotation.y += 0.005 * frameScale;
      meshRef.current.rotation.z += 0.002 * frameScale;
      
      if (material.uniforms[Uniforms.INTENSITY]) {
          material.uniforms[Uniforms.INTENSITY].value = intensityRef?.current ?? intensity;
      }
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} />;
};
