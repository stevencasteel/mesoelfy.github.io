'use client';

import { Canvas } from '@react-three/fiber';
import { GameDirector } from './GameDirector';
import { CameraRig } from './vfx/CameraRig';
import { RenderDirector } from './RenderDirector';
import { RenderGovernor } from './RenderGovernor';
import { useLayerDpr } from './renderScale';
import { useStore } from '@/engine/state/global/useStore';
import { lazy, Suspense } from 'react';
import { registerAllAssets } from '@/ui/sim/assets/AssetCatalog';
import { CAMERA_CONFIG } from '@/engine/config/CameraConfig';
import { useDocumentHidden } from './hooks/useDocumentHidden';

// Geometry and materials must be known before any actor mounts (this module only loads in the browser)
registerAllAssets();

const GalleryStage = lazy(() =>
  import('./stages/GalleryStage').then((m) => ({ default: m.GalleryStage }))
);
const LabStage = lazy(() =>
  import('./stages/LabStage').then((m) => ({ default: m.LabStage }))
);

export const GameOverlay = () => {
  const bootState = useStore((s) => s.bootState);
  const sandboxView = useStore((s) => s.sandboxView);
  const isSimulationPaused = useStore((s) => s.isSimulationPaused);
  const isHidden = useDocumentHidden();

  const isGallery = bootState === 'sandbox' && sandboxView === 'gallery';
  const isLab = bootState === 'sandbox' && sandboxView === 'lab';
  
  const dpr = useLayerDpr('game');

  return (
    <div className="fixed inset-0 z-[60] w-full h-full pointer-events-none overflow-hidden">
      <Canvas
        frameloop={isSimulationPaused || isHidden ? 'never' : 'always'}
        dpr={dpr}
        orthographic={!isGallery && !isLab}
        camera={
            isGallery ? { position: [5, 5, 10], fov: 45 } : 
            isLab ? { position: [0, 0, 10], fov: 50 } :
            { zoom: CAMERA_CONFIG.BASE_ZOOM, position: [0, 0, 100] }
        }
        gl={{ 
          alpha: true, 
          antialias: true,
          stencil: false,
          powerPreference: "high-performance"
        }}
        // FIX: Ensure transparent background so we see SceneCanvas behind it
        style={{ background: 'transparent' }}
        eventSource={typeof document !== 'undefined' ? document.body : undefined}
        eventPrefix="client"
      >
        {isLab ? (
            <Suspense fallback={null}>
                <LabStage />
            </Suspense>
        ) : isGallery ? (
            <Suspense fallback={null}>
                <GalleryStage />
            </Suspense>
        ) : (
            <>
                <GameDirector />
                <CameraRig />
                <RenderDirector />
                <RenderGovernor />
            </>
        )}
      </Canvas>
    </div>
  );
};
