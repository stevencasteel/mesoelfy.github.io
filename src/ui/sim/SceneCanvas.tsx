'use client';

import { Canvas } from '@react-three/fiber';
import { WireframeFloor } from '@/ui/sim/vfx/WireframeFloor';
import { MatrixRain } from '@/ui/sim/vfx/MatrixRain';
import { Suspense, useState } from 'react';
import { clsx } from 'clsx';
import { useStore } from '@/engine/state/global/useStore';
import { useLayerDpr } from '@/ui/sim/renderScale';
import { useDocumentHidden } from '@/ui/sim/hooks/useDocumentHidden';

interface SceneCanvasProps {
  children?: React.ReactNode;
  className?: string;
}

export const SceneCanvas = ({ children, className }: SceneCanvasProps) => {
  const [ready, setReady] = useState(false);
  const isSimulationPaused = useStore((s) => s.isSimulationPaused);
  const dpr = useLayerDpr('backdrop');
  const isHidden = useDocumentHidden();

  return (
    <div 
        // Wrapper: Always black, handles the "Fade In" logic from page.tsx via className
        className={clsx("fixed inset-0 w-full h-full z-0 pointer-events-none transition-all duration-[2000ms] ease-out bg-black", className)}
        style={{ backgroundColor: '#000000' }}
    >
      <Canvas 
        frameloop={isSimulationPaused || isHidden ? 'never' : 'always'}
        camera={{ position: [0, 2, 10], fov: 45 }}
        // Both layers here smooth their own lines in the shader, so multisampling would buy nothing
        gl={{ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' }}
        dpr={dpr}
        // Canvas Element: Force black bg, start invisible to prevent white flash
        style={{ background: '#000000', opacity: ready ? 1 : 0, transition: 'opacity 0.2s ease-in' }}
        onCreated={({ gl }) => {
          gl.setClearColor('#000000', 1);
          // Defer visibility slightly to ensure first frame is drawn
          requestAnimationFrame(() => setReady(true));
        }}
      >
        <color attach="background" args={['#000']} />
        <fog attach="fog" args={['#000', 2, 30]} />
        <MatrixRain />
        <WireframeFloor />
        <ambientLight intensity={0.2} />
        <Suspense fallback={null}>
           {children}
        </Suspense>
      </Canvas>
    </div>
  );
};
