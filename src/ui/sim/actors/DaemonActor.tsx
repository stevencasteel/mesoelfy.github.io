import { useEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameContext } from '@/engine/state/GameContext';
import { Tag } from '@/engine/ecs/types';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { PALETTE } from '@/engine/config/Palette';
import { GLOW_BLENDING } from '@/engine/graphics/GlowBlending';

/**
 * Allied daemon / pickup visual: lime-green (never hostile red/magenta, never player cyan),
 * a distinct spinning ring + 4-point sparkle chip silhouette that bobs in place, with a
 * charge orb that swells as the daemon charges its shot.
 */
const MAX_DAEMONS = 5;
const BOB_AMPLITUDE = 0.16;

const createSparkleGeo = () => {
  const shape = new THREE.Shape();
  const outer = 0.46;
  const inner = 0.13;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

const GLOW_VERT = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GLOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vPos;
  void main() {
    float r = length(vPos);
    float pulse = 0.8 + 0.2 * sin(uTime * 5.0);
    float a = exp(-r * r * 3.2) * 0.6 * pulse * (1.0 - smoothstep(0.85, 1.0, r));
    if (a < 0.01) discard;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), exp(-r * r * 14.0) * 0.6), a);
  }
`;

interface DaemonItem {
  root: THREE.Group;
  ring: THREE.Mesh;
  ring2: THREE.Mesh;
  sparkle: THREE.Mesh;
  orb: THREE.Mesh;
}

export const DaemonActor = () => {
  const { registry } = useGameContext();
  const groupRef = useRef<THREE.Group>(null);
  const { items: pool, glowMat, dispose } = useMemo(() => {
      const items: DaemonItem[] = [];
      const ringGeo = new THREE.TorusGeometry(0.62, 0.05, 6, 40);
      const ring2Geo = new THREE.TorusGeometry(0.78, 0.025, 4, 40);
      const sparkleGeo = createSparkleGeo();
      const orbGeo = new THREE.IcosahedronGeometry(0.2, 1);
      const glowGeo = new THREE.CircleGeometry(1.25, 32);
      const ringMat = new THREE.MeshBasicMaterial({ color: PALETTE.PICKUP.PRIMARY, toneMapped: false, depthTest: false, transparent: true });
      const ring2Mat = new THREE.MeshBasicMaterial({ color: PALETTE.PICKUP.LIGHT, toneMapped: false, depthTest: false, transparent: true, opacity: 0.7 });
      const sparkleMat = new THREE.MeshBasicMaterial({ color: PALETTE.PICKUP.LIGHT, toneMapped: false, depthTest: false, transparent: true });
      const orbMat = new THREE.MeshBasicMaterial({ color: '#FFFFFF', toneMapped: false, depthTest: false, transparent: true });
      const glow = new THREE.ShaderMaterial({
          vertexShader: GLOW_VERT,
          fragmentShader: GLOW_FRAG,
          uniforms: {
              uColor: { value: new THREE.Color(0.616, 1.0, 0.239) },
              uTime: { value: 0 },
          },
          transparent: true,
          depthWrite: false,
          depthTest: false,
          ...GLOW_BLENDING,
      });

      for (let i = 0; i < MAX_DAEMONS; i++) {
          const root = new THREE.Group();
          const glowMesh = new THREE.Mesh(glowGeo, glow);
          glowMesh.renderOrder = 14;
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.renderOrder = 15;
          const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
          ring2.renderOrder = 15;
          const sparkle = new THREE.Mesh(sparkleGeo, sparkleMat);
          sparkle.renderOrder = 16;
          const orb = new THREE.Mesh(orbGeo, orbMat);
          orb.renderOrder = 17;
          root.add(glowMesh);
          root.add(ring2);
          root.add(ring);
          root.add(sparkle);
          root.add(orb);
          root.visible = false;
          items.push({ root, ring, ring2, sparkle, orb });
      }
      return {
          items,
          glowMat: glow,
          dispose: () => {
              ringGeo.dispose();
              ring2Geo.dispose();
              sparkleGeo.dispose();
              orbGeo.dispose();
              glowGeo.dispose();
              ringMat.dispose();
              ring2Mat.dispose();
              sparkleMat.dispose();
              orbMat.dispose();
              glow.dispose();
          }
      };
  }, []);

  useEffect(() => dispose, [dispose]);

  useFrame((state) => {
      if (!groupRef.current) return;
      const t = state.clock.elapsedTime;
      glowMat.uniforms.uTime.value = t;

      let activeCount = 0;

      for (const entity of registry.getByTag(Tag.PLAYER)) {
          if (!entity.active) continue;

          const id = entity.getComponent<IdentityData>(ComponentType.Identity);
          if (id?.variant === EnemyTypes.DAEMON) {
              const item = pool[activeCount];
              item.root.visible = true;

              const transform = entity.getComponent<TransformData>(ComponentType.Transform);
              const ai = entity.getComponent<AIStateData>(ComponentType.State);

              if (transform) {
                  const phase = activeCount * 1.7;
                  item.root.position.set(transform.x, transform.y + Math.sin(t * 3.2 + phase) * BOB_AMPLITUDE, 0.2);
                  // Coin-like 3D spin of the ring + counter-rotating sparkle chip
                  item.ring.rotation.set(0, t * 2.6 + phase, 0);
                  item.ring2.rotation.set(t * 1.3 + phase, 0, 0);
                  item.sparkle.rotation.z = -t * 1.8 + phase;
                  const charge = ai?.data.chargeProgress || 0;
                  const sparkleScale = 0.9 + 0.12 * Math.sin(t * 6.0 + phase);
                  item.sparkle.scale.setScalar(sparkleScale);
                  let orbScale = 0.35 + 0.65 * charge;
                  if (charge >= 1.0) orbScale *= 1.0 + Math.sin(t * 10) * 0.12;
                  item.orb.scale.setScalar(orbScale);
              }

              activeCount++;
              if (activeCount >= MAX_DAEMONS) break;
          }
      }

      for (let i = activeCount; i < MAX_DAEMONS; i++) {
          pool[i].root.visible = false;
      }
  });

  return (
    <group ref={groupRef}>
        {pool.map((item, i) => (
            <primitive key={i} object={item.root} />
        ))}
    </group>
  );
};
