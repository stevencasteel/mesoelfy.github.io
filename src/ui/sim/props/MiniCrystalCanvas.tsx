'use client';

import { Canvas } from '@react-three/fiber';
import { Float, MeshDistortMaterial } from '@react-three/drei';
import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '@/engine/state/global/useStore';
import { PALETTE } from '@/engine/config/Palette';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { useDocumentHidden } from '@/ui/sim/hooks/useDocumentHidden';
import { displayHp, hpBand, HpBand, VITALS_COLORS } from '@/ui/kit/atoms/vitalsBands';

// Crystal colour follows the same PLAYER_HP bands as the vitals ring + readout around it
// (STABLE green / DAMAGED warning white / CRITICAL red), so the whole IDENTITY_CORE widget agrees.
// Round 4 grammar: player-driven repair / reboot is the player's own cyan (same as the HUD repair
// chips and the death overlay), never gold/yellow.
const COLORS = {
  SAFE: new THREE.Color(VITALS_COLORS.STABLE),
  WARN: new THREE.Color(VITALS_COLORS.DAMAGED),
  CRIT: new THREE.Color(VITALS_COLORS.CRITICAL),
  EMISSIVE_SAFE: new THREE.Color(PALETTE.GREEN.DARK),
  EMISSIVE_WARN: new THREE.Color('#3A2622'),
  EMISSIVE_CRIT: new THREE.Color('#5a0f08'),
  // Healing (player repairing a panel): bright white-cyan
  HEAL_BASE: new THREE.Color('#BFFBFF'),
  HEAL_EMISSIVE: new THREE.Color('#00707D'),
  // Reviving (pilot reboot in progress): deep repair cyan
  REVIVE_BASE: new THREE.Color('#00C8E0'),
  REVIVE_EMISSIVE: new THREE.Color('#00454D'),
  // Player down (SIGNAL_LOST): hot red so the reboot target reads at a glance
  DEAD_BASE: new THREE.Color(VITALS_COLORS.CRITICAL),
  DEAD_EMISSIVE: new THREE.Color('#5a0f08'),
};

/** Instance type of drei's <MeshDistortMaterial> (the class itself is not exported). */
type DistortMaterial = React.ComponentRef<typeof MeshDistortMaterial>;

const SpinningGem = () => {
  const meshRef = useRef<THREE.Mesh>(null);
  const materialRef = useRef<DistortMaterial | null>(null);
  
  const [interactionState, setInteractionState] = useState(0);
  const [isDead, setIsDead] = useState(false);
  const hpRef = useRef(1);
  const maxHpRef = useRef(1);
  const bandRef = useRef<HpBand>('STABLE');

  const syncBand = () => {
    const max = maxHpRef.current;
    // Same floored HP as the readout, so crystal colour, ring and number flip bands together.
    bandRef.current = hpBand(max > 0 ? displayHp(hpRef.current) / max : 1);
  };

  // Sync high-frequency state (HP band lives in a ref: no React re-render per tick)
  useGameStream('PLAYER_INTERACTION_STATE', setInteractionState);
  useGameStream('PLAYER_MAX_HEALTH', (max) => {
    maxHpRef.current = max;
    syncBand();
  });
  useGameStream('PLAYER_HEALTH', (hp) => {
    hpRef.current = hp;
    syncBand();
    const dead = hp <= 0;
    setIsDead((prev) => (prev === dead ? prev : dead));
  });

  const currentColor = useRef(COLORS.SAFE.clone());
  const currentEmissive = useRef(COLORS.EMISSIVE_SAFE.clone());

  useEffect(() => {
    const mesh = meshRef.current;
    const mat = materialRef.current;
    return () => {
      mesh?.geometry?.dispose();
      mat?.dispose?.();
    };
  }, []);

  useFrame((state, delta) => {
    if (!meshRef.current || !materialRef.current) return;

    let targetColor = COLORS.SAFE;
    let targetEmissive = COLORS.EMISSIVE_SAFE;
    let speed = 0.01;
    let distort = 0.3;
    let shake = 0;
    let wireframe = true;

    // 1. STATE LOGIC
    if (interactionState === 1) { // HEALING (Standard)
        targetColor = COLORS.HEAL_BASE;
        targetEmissive = COLORS.HEAL_EMISSIVE;
        speed = 0.15; // Fast spin
        distort = 0.6;
        wireframe = false; // SOLID
    } else if (interactionState === 2) { // REVIVING (deep repair cyan)
        targetColor = COLORS.REVIVE_BASE;
        targetEmissive = COLORS.REVIVE_EMISSIVE;
        speed = 0.05;
        distort = 1.0; // Extreme distortion
        wireframe = false; // SOLID
    } else if (isDead) { // SIGNAL_LOST: red, slow, glitchy — "hover me to reboot"
        targetColor = COLORS.DEAD_BASE;
        targetEmissive = COLORS.DEAD_EMISSIVE;
        speed = 0.025;
        distort = 0.55;
        shake = 0.04;
    } else {
        // IDLE Logic: PLAYER_HP band
        const band = bandRef.current;
        if (band === 'CRITICAL') {
            targetColor = COLORS.CRIT;
            targetEmissive = COLORS.EMISSIVE_CRIT;
            speed = 0.08; 
            distort = 0.8;
            shake = 0.1;
        } else if (band === 'DAMAGED') {
            targetColor = COLORS.WARN;
            targetEmissive = COLORS.EMISSIVE_WARN;
            speed = 0.04;
            distort = 0.5;
            shake = 0.02;
        }
    }

    // 2. APPLY PHYSICS (delta-time normalized to 60fps baseline)
    const dt = Math.min(delta, 0.1);
    const frameScale = dt * 60;
    meshRef.current.rotation.y += speed * frameScale;
    meshRef.current.rotation.z += speed * 0.5 * frameScale;
    
    if (shake > 0) {
        meshRef.current.position.x = (Math.random() - 0.5) * shake;
        meshRef.current.position.y = (Math.random() - 0.5) * shake;
    } else {
        const settle = Math.min(1, dt * 6);
        meshRef.current.position.x = THREE.MathUtils.lerp(meshRef.current.position.x, 0, settle);
        meshRef.current.position.y = THREE.MathUtils.lerp(meshRef.current.position.y, 0, settle);
    }

    // 3. COLOR LERP
    currentColor.current.lerp(targetColor, dt * 5.0);
    currentEmissive.current.lerp(targetEmissive, dt * 5.0);

    // 4. UPDATE MATERIAL
    materialRef.current.color.copy(currentColor.current);
    materialRef.current.emissive.copy(currentEmissive.current);
    materialRef.current.distort = THREE.MathUtils.lerp(materialRef.current.distort, distort, dt);
    materialRef.current.wireframe = wireframe;
  });

  return (
    <Float speed={2} rotationIntensity={0.5} floatIntensity={0.5}>
      <mesh ref={meshRef} scale={1.8}>
        <octahedronGeometry args={[1, 0]} />
        <MeshDistortMaterial
          ref={materialRef}
          color={PALETTE.GREEN.PRIMARY}
          emissive={PALETTE.GREEN.DARK}
          roughness={0.1}
          metalness={0.9}
          distort={0.3}
          speed={2}
          wireframe={true}
        />
      </mesh>
    </Float>
  );
};

export const MiniCrystalCanvas = () => {
  const isSimulationPaused = useStore((s) => s.isSimulationPaused);
  const graphicsMode = useStore((s) => s.graphicsMode);
  const isHidden = useDocumentHidden();

  return (
    <div className="w-full h-full bg-black">
      <Canvas 
        frameloop={isSimulationPaused || isHidden ? 'never' : 'always'}
        dpr={graphicsMode === 'POTATO' ? 1 : [1, 1.5]}
        camera={{ position: [0, 0, 5] }} 
        gl={{ alpha: true }}
        style={{ background: '#000000' }}
      >
        <ambientLight intensity={0.5} />
        <pointLight position={[10, 10, 10]} intensity={1} color={PALETTE.GREEN.GLOW} />
        <pointLight position={[-10, -10, -10]} intensity={0.5} color={PALETTE.GREEN.DIM} />
        <SpinningGem />
      </Canvas>
    </div>
  );
};
