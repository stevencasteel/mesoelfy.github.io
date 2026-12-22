import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, memo } from 'react';
import { GameBootstrapper } from '@/engine/services/GameBootstrapper';
import { GameEngineCore } from '@/engine/services/GameEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { createEngineQA, MesoQATelemetry } from '@/engine/services/EngineQA';
import { InputSystem } from '@/engine/systems/InputSystem';
import { CurrentScenarioInfo } from '@/engine/systems/WaveSystem';
import { IPanelSystem } from '@/engine/interfaces';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { useStore } from '@/engine/state/global/useStore';
import { useRunStore } from '@/engine/run/useRunStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { useEngineStoreBridge } from './hooks/useEngineStoreBridge';
import { ENGINE_READY_EVENT } from '@/ui/config/DOMConfig';

export type { MesoQATelemetry } from '@/engine/services/EngineQA';

export interface MesoQABridge {
  skipBoot: () => void;
  jumpScenario: (id: string, immediate?: boolean) => CurrentScenarioInfo | null;
  clearWave: () => void;
  failRun: () => void;
  spawnWaveTest: (type: string, count?: number, x?: number, y?: number) => number[];
  setOverdrive: (val: number) => void;
  setBossPhase: (phase: 1 | 2 | 3) => void;
  grantUpgradePoints: (n?: number) => void;
  triggerOverclock: (panelId: string) => boolean;
  restoreArena: (clearEnemies?: boolean) => void;
  stepSim: (seconds: number) => number;
  /**
   * Freeze the real-time engine loop (R3F keeps rendering) so the simulation only advances via
   * fixed-step stepSim() calls — HUD, screenshot and telemetry then describe one instant.
   */
  setRealtimeFrozen: (frozen: boolean) => void;
  getTelemetry: () => MesoQATelemetry;
}

declare global {
  interface Window {
    __MESO_QA__?: MesoQABridge;
  }
}

export const GameDirector = memo(() => {
  const { viewport, size } = useThree();
  const engineRef = useRef<GameEngineCore | null>(null);
  const simClockRef = useRef<number>(0);
  const realtimeFrozenRef = useRef<boolean>(false);
  const avgFrameMsRef = useRef<number>(0);
  const viewportSizeRef = useRef({ viewport, size });
  viewportSizeRef.current = { viewport, size };
  
  // 1. Mount the bridge
  const syncBridge = useEngineStoreBridge(engineRef);

  useEffect(() => {
    // 2. Boot Engine
    const engine = GameBootstrapper();
    engineRef.current = engine;
    const { viewport: initialViewport, size: initialSize } = viewportSizeRef.current;
    engine.updateViewport(
      initialViewport.width,
      initialViewport.height,
      initialSize.width,
      initialSize.height
    );
    
    // Push initial Zustand state into the engine immediately
    syncBridge();
    
    // 3. Pre-Warm Audio
    AudioSystem.init();

    // 4. Event-driven Panel Sync (single post-mount refresh + resize observer / resize listener)
    const refreshPanels = () => {
        try {
            const panelSys = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
            panelSys.refreshAll();
        } catch {}
    };

    window.dispatchEvent(new Event(ENGINE_READY_EVENT));
    const rafId = requestAnimationFrame(refreshPanels);
    window.addEventListener('resize', refreshPanels);

    let bodyObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && document.body) {
        bodyObserver = new ResizeObserver(refreshPanels);
        bodyObserver.observe(document.body);
    }

    // 5. Dev / QA Bridge (exposed outside production or when ?qa=1 is present)
    const isQAEnabled =
      typeof window !== 'undefined' &&
      (process.env.NODE_ENV !== 'production' || window.location.search.includes('qa=1'));

    let qaBridgeRef: MesoQABridge | null = null;
    if (isQAEnabled) {
      const engineQA = createEngineQA({
        getEngine: () => engineRef.current,
        clock: simClockRef,
        onArenaRestored: () => syncBridge(),
      });

      qaBridgeRef = {
        skipBoot: () => {
          const appStore = useStore.getState();
          appStore.setIntroDone(true);
          appStore.setBootState('active');
          appStore.closeModal();
          try {
            AudioSystem.init();
          } catch {}
          syncBridge();
          refreshPanels();
          useRunStore.getState().startRun();
          requestAnimationFrame(refreshPanels);
        },
        jumpScenario: engineQA.jumpScenario,
        clearWave: engineQA.clearWave,
        failRun: engineQA.failRun,
        spawnWaveTest: engineQA.spawnWaveTest,
        setOverdrive: engineQA.setOverdrive,
        setBossPhase: engineQA.setBossPhase,
        grantUpgradePoints: engineQA.grantUpgradePoints,
        triggerOverclock: engineQA.triggerOverclock,
        restoreArena: engineQA.restoreArena,
        stepSim: engineQA.stepSim,
        setRealtimeFrozen: (frozen: boolean) => {
          realtimeFrozenRef.current = Boolean(frozen);
        },
        getTelemetry: (): MesoQATelemetry => {
          const rawAvgMs = avgFrameMsRef.current > 0 ? avgFrameMsRef.current : 16.67;
          return {
            ...engineQA.getTelemetry(),
            fps: Math.round((1000 / Math.max(1, rawAvgMs)) * 10) / 10,
            avgFrameMs: Math.round(rawAvgMs * 10) / 10,
          };
        },
      };

      window.__MESO_QA__ = qaBridgeRef;
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', refreshPanels);
      bodyObserver?.disconnect();
      if (qaBridgeRef && typeof window !== 'undefined' && window.__MESO_QA__ === qaBridgeRef) {
        delete window.__MESO_QA__;
      }
      engine.teardown();
      engineRef.current = null;
    };
  }, [syncBridge]); 

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.updateViewport(viewport.width, viewport.height, size.width, size.height);
      try {
        const input = ServiceLocator.getSystem<InputSystem>('InputSystem');
        input.updateBounds(viewport.width, viewport.height);
      } catch {}
    }
  }, [viewport, size]);

  useFrame((state, delta) => {
    if (delta > 0 && Number.isFinite(delta)) {
      const clampedMs = Math.min(250, delta * 1000);
      avgFrameMsRef.current =
        avgFrameMsRef.current <= 0
          ? clampedMs
          : avgFrameMsRef.current * 0.9 + clampedMs * 0.1;
    }

    if (engineRef.current) {
      try {
          const input = ServiceLocator.getSystem<InputSystem>('InputSystem');
          const x = (state.pointer.x * viewport.width) / 2;
          const y = (state.pointer.y * viewport.height) / 2;
          input.updateCursor(x, y);

          simClockRef.current = Math.max(simClockRef.current, state.clock.elapsedTime);
          // Frozen (QA capture): zero-delta update => no fixed ticks, render-phase systems still run
          engineRef.current.update(realtimeFrozenRef.current ? 0 : delta, simClockRef.current);
      } catch (e: unknown) {
          console.error("Game Loop Critical Failure:", e);
          const msg = e instanceof Error ? e.message : String(e);
          GameEventBus.emit(GameEvents.LOG_DEBUG, { msg: `CRITICAL LOOP FAIL: ${msg}`, source: 'GameDirector' });
      }
    }
  });

  return null;
});

GameDirector.displayName = 'GameDirector';
