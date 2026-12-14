import { useEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MaterialFactory } from '@/engine/graphics/MaterialFactory';
import { ShaderLib } from '@/engine/graphics/ShaderLib';
import { addBarycentricCoordinates } from '@/engine/math/GeometryUtils';
import { Uniforms } from '@/engine/graphics/Uniforms';

interface GlitchGhostProps {
    intensity?: number;
    intensityRef?: React.RefObject<number>;
}

export const GlitchGhost = ({ intensity = 0.5, intensityRef }: GlitchGhostProps) => {
  const meshRef = useRef<THREE.Mesh>(null);
  const geometry = useMemo(() => {
      const geo = new THREE.IcosahedronGeometry(2, 2);
      return addBarycentricCoordinates(geo);
  }, []);

  const material = useMemo(() => {
      return MaterialFactory.create('MAT_GLITCH', {
          ...ShaderLib.presets.glitch,
          uniforms: {
              [Uniforms.INTENSITY]: { value: 0.0 },
              [Uniforms.FREQUENCY]: { value: 2.0 },
              [Uniforms.SPEED]: { value: 1.0 }
          }
      });
  }, []);

  useEffect(() => {
      return () => {
          geometry.dispose();
          MaterialFactory.dispose('MAT_GLITCH');
      };
  }, [geometry]);

  useFrame((state, delta) => {
      if (!meshRef.current) return;
      const frameScale = Math.min(delta, 0.1) * 60;
      meshRef.current.rotation.y += 0.01 * frameScale;
      meshRef.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.5) * 0.2;
      if (material.uniforms[Uniforms.INTENSITY]) {
          const targetIntensity = intensityRef?.current ?? intensity;
          material.uniforms[Uniforms.INTENSITY].value = THREE.MathUtils.lerp(
              material.uniforms[Uniforms.INTENSITY].value, 
              targetIntensity, 
              Math.min(1, delta * 6)
          );
      }
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} />;
};
