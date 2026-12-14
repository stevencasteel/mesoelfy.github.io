import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, memo } from 'react';
import { GameBootstrapper } from '@/engine/services/GameBootstrapper';
import { GameEngineCore } from '@/engine/services/GameEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { InputSystem } from '@/engine/systems/InputSystem';
import { WaveSystem, CurrentScenarioInfo } from '@/engine/systems/WaveSystem';
import { IPanelSystem } from '@/engine/interfaces';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { PanelId } from '@/engine/config/PanelConfig';
import { getScenarioByIndex, ScenarioId } from '@/engine/config/Scenarios';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { useEngineStoreBridge } from './hooks/useEngineStoreBridge';

export interface MesoQATelemetry {
  activeEntities: number;
  enemiesByType: Record<string, number>;
  score: number;
  combo: number;
  overdrive: number;
  sector: number;
  scenario: ScenarioId;
  bossHp: number;
  bossMaxHp: number;
  bossPhase: number;
  systemIntegrity: number;
  playerHealth: number;
  panelHijacks: PanelId[];
  panelOverclocks: PanelId[];
}

export interface MesoQABridge {
  skipBoot: () => void;
  jumpScenario: (id: string) => CurrentScenarioInfo | null;
  spawnWaveTest: (type: string, count?: number, x?: number, y?: number) => number[];
  setOverdrive: (val: number) => void;
  setBossPhase: (phase: 1 | 2 | 3) => void;
  grantUpgradePoints: (n?: number) => void;
  getTelemetry: () => MesoQATelemetry;
}

declare global {
  interface Window {
    __MESO_QA__?: MesoQABridge;
  }
}

const ALL_PANEL_IDS: readonly PanelId[] = [
  PanelId.IDENTITY,
  PanelId.SOCIAL,
  PanelId.FEED,
  PanelId.ART,
  PanelId.VIDEO,
];

export const GameDirector = memo(() => {
  const { viewport, size } = useThree();
  const engineRef = useRef<GameEngineCore | null>(null);
  
  // 1. Mount the bridge
  const syncBridge = useEngineStoreBridge(engineRef);

  useEffect(() => {
    // 2. Boot Engine
    const engine = GameBootstrapper();
    engineRef.current = engine;
    engine.updateViewport(viewport.width, viewport.height, size.width, size.height);
    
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
      const getWaveSystem = (): WaveSystem | null => {
        try {
          return ServiceLocator.getSystem<WaveSystem>('WaveSystem');
        } catch {
          return null;
        }
      };

      qaBridgeRef = {
        skipBoot: () => {
          const appStore = useStore.getState();
          appStore.setIntroDone(true);
          appStore.setBootState('active');
          appStore.closeModal();
          appStore.setSimulationPaused(false);
          try {
            AudioSystem.init();
          } catch {}
          useGameStore.getState().startGame();
          syncBridge();
          refreshPanels();
          requestAnimationFrame(refreshPanels);
        },

        jumpScenario: (id: string) => {
          const waveSys = getWaveSystem();
          return waveSys ? waveSys.jumpToScenario(id) : null;
        },

        spawnWaveTest: (type: string, count = 1, x?: number, y?: number) => {
          const waveSys = getWaveSystem();
          return waveSys ? waveSys.spawnWaveTest(type, count, x, y) : [];
        },

        setOverdrive: (val: number) => {
          const clamped = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
          GameStream.set('OVERDRIVE', clamped);
        },

        setBossPhase: (phase: 1 | 2 | 3) => {
          const waveSys = getWaveSystem();
          if (!waveSys) return;
          const clamped = Math.max(1, Math.min(3, Math.round(phase))) as 1 | 2 | 3;
          waveSys.setBossPhase(clamped);
        },

        grantUpgradePoints: (n = 1) => {
          const amount = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1;
          GameEventBus.emit(GameEvents.GRANT_UPGRADE_POINTS, { amount });
        },

        getTelemetry: (): MesoQATelemetry => {
          let activeEntities = 0;
          const enemiesByType: Record<string, number> = {};

          try {
            const registry = ServiceLocator.getRegistry();
            activeEntities = registry.getStats().active;
            for (const entity of registry.getByTag(Tag.ENEMY)) {
              if (!entity.active) continue;
              const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
              const key = identity?.variant || 'unknown';
              enemiesByType[key] = (enemiesByType[key] || 0) + 1;
            }
          } catch {}

          const waveSys = getWaveSystem();
          const scenarioInfo = waveSys ? waveSys.getCurrentScenarioInfo() : null;
          const fallbackStage = getScenarioByIndex(GameStream.get('SCENARIO_INDEX'));

          const panelHijacks: PanelId[] = [];
          const panelOverclocks: PanelId[] = [];
          for (const id of ALL_PANEL_IDS) {
            const upper = id.toUpperCase();
            if (GameStream.get(`PANEL_HIJACKED_${upper}` as StreamKey) > 0) {
              panelHijacks.push(id);
            }
            if (GameStream.get(`PANEL_OVERCLOCK_${upper}` as StreamKey) > 0) {
              panelOverclocks.push(id);
            }
          }

          return {
            activeEntities,
            enemiesByType,
            score: GameStream.get('SCORE'),
            combo: GameStream.get('COMBO'),
            overdrive: GameStream.get('OVERDRIVE'),
            sector: scenarioInfo?.sector ?? GameStream.get('SECTOR'),
            scenario: scenarioInfo?.id ?? fallbackStage.id,
            bossHp: GameStream.get('BOSS_HP'),
            bossMaxHp: GameStream.get('BOSS_MAX_HP'),
            bossPhase: GameStream.get('BOSS_PHASE'),
            systemIntegrity: GameStream.get('SYSTEM_INTEGRITY'),
            playerHealth: GameStream.get('PLAYER_HEALTH'),
            panelHijacks,
            panelOverclocks,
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
    if (engineRef.current) {
      try {
          const input = ServiceLocator.getSystem<InputSystem>('InputSystem');
          const x = (state.pointer.x * viewport.width) / 2;
          const y = (state.pointer.y * viewport.height) / 2;
          input.updateCursor(x, y);
          
          engineRef.current.update(delta, state.clock.elapsedTime);
      } catch (e: any) {
          console.error("Game Loop Critical Failure:", e);
          GameEventBus.emit(GameEvents.LOG_DEBUG, { msg: `CRITICAL LOOP FAIL: ${e.message}`, source: 'GameDirector' });
      }
    }
  });

  return null;
});

GameDirector.displayName = 'GameDirector';
