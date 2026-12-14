import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, memo } from 'react';
import { GameBootstrapper } from '@/engine/services/GameBootstrapper';
import { GameEngineCore } from '@/engine/services/GameEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { InputSystem } from '@/engine/systems/InputSystem';
import { WaveSystem, CurrentScenarioInfo } from '@/engine/systems/WaveSystem';
import { PANEL_BUFF_META, PanelBuffSystem } from '@/engine/systems/PanelBuffSystem';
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
import { HealthData } from '@/engine/ecs/components/HealthData';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { useEngineStoreBridge } from './hooks/useEngineStoreBridge';

export interface MesoQATelemetry {
  activeEntities: number;
  enemiesByType: Record<string, number>;
  projectileCount: number;
  stageTimer: number;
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
  fps: number;
  avgFrameMs: number;
}

export interface MesoQABridge {
  skipBoot: () => void;
  jumpScenario: (id: string, immediate?: boolean) => CurrentScenarioInfo | null;
  spawnWaveTest: (type: string, count?: number, x?: number, y?: number) => number[];
  setOverdrive: (val: number) => void;
  setBossPhase: (phase: 1 | 2 | 3) => void;
  grantUpgradePoints: (n?: number) => void;
  triggerOverclock: (panelId: string) => boolean;
  restoreArena: (clearEnemies?: boolean) => void;
  stepSim: (seconds: number) => number;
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

const FIXED_SIM_DT = 1 / 60;

export const GameDirector = memo(() => {
  const { viewport, size } = useThree();
  const engineRef = useRef<GameEngineCore | null>(null);
  const simClockRef = useRef<number>(0);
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

        jumpScenario: (id: string, immediate = false) => {
          const waveSys = getWaveSystem();
          return waveSys ? waveSys.jumpToScenario(id, immediate) : null;
        },

        spawnWaveTest: (type: string, count = 1, x?: number, y?: number) => {
          const waveSys = getWaveSystem();
          return waveSys ? waveSys.spawnWaveTest(type, count, x, y) : [];
        },

        setOverdrive: (val: number) => {
          const clamped = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
          GameStream.set('OVERDRIVE', clamped);
          if (clamped <= 0) {
            GameStream.set('OVERDRIVE_ACTIVE', 0);
            GameEventBus.emit(GameEvents.OVERDRIVE_ENDED, null);
          }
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

        triggerOverclock: (panelId: string): boolean => {
          const normalized = panelId.trim().toLowerCase();
          const matchedId = ALL_PANEL_IDS.find((id) => id.toLowerCase() === normalized);
          if (!matchedId) return false;

          try {
            const buffSys = ServiceLocator.getSystem<PanelBuffSystem>('PanelBuffSystem') as PanelBuffSystem & {
              forceOverclock?: (id: PanelId) => void;
            };
            if (typeof buffSys.forceOverclock === 'function') {
              buffSys.forceOverclock(matchedId);
              return true;
            }
          } catch {}

          const upper = matchedId.toUpperCase();
          GameStream.set(`PANEL_OVERCLOCK_${upper}` as StreamKey, 1);

          let originX = 0;
          let originY = 0;
          try {
            const panelSys = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
            const rect = panelSys.getPanelRect(matchedId);
            if (rect) {
              originX = rect.x;
              originY = rect.y;
            }
          } catch {}

          const meta = PANEL_BUFF_META[matchedId];
          GameEventBus.emit(GameEvents.PANEL_OVERCLOCKED, {
            id: matchedId,
            duration: 6.0,
            buffLabel: meta.overclockLabel,
          });
          GameEventBus.emit(GameEvents.SHOCKWAVE, {
            x: originX,
            y: originY,
            radius: 14,
            color: '#FFD700',
            intensity: 0.95,
          });
          return true;
        },

        restoreArena: (clearEnemies = false) => {
          try {
            const panelSys = ServiceLocator.getSystem<IPanelSystem & { reset?: () => void }>('PanelRegistrySystem');
            if (typeof panelSys.reset === 'function') {
              panelSys.reset();
            }
            panelSys.refreshAll();
          } catch {}

          for (const id of ALL_PANEL_IDS) {
            const upper = id.toUpperCase();
            GameStream.set(`PANEL_HIJACKED_${upper}` as StreamKey, 0);
            GameStream.set(`PANEL_OVERCLOCK_${upper}` as StreamKey, 0);
          }

          GameStream.set('OVERDRIVE_ACTIVE', 0);

          if (clearEnemies) {
            const core = engineRef.current;
            if (core) {
              for (const ent of Array.from(core.registry.getByTag(Tag.ENEMY))) {
                if (ent.active) core.registry.destroyEntity(ent.id);
              }
              for (const ent of Array.from(core.registry.getByTag(Tag.PROJECTILE))) {
                if (ent.active) core.registry.destroyEntity(ent.id);
              }
            }
          }

          const core = engineRef.current;
          if (core) {
            for (const p of core.registry.getByTag(Tag.PLAYER)) {
              if (!p.active) continue;
              const id = p.getComponent<IdentityData>(ComponentType.Identity);
              if (id?.variant !== 'PLAYER') continue;
              const health = p.getComponent<HealthData>(ComponentType.Health);
              if (health) {
                health.current = health.max;
                GameStream.set('PLAYER_HEALTH', health.current);
              }
            }
          }
          useGameStore.getState().startGame();
          syncBridge();
        },

        stepSim: (seconds: number): number => {
          const core = engineRef.current;
          if (!core || !Number.isFinite(seconds) || seconds <= 0) return 0;
          const ticks = Math.max(1, Math.min(3600, Math.round(seconds * 60)));
          for (let i = 0; i < ticks; i++) {
            simClockRef.current += FIXED_SIM_DT;
            core.update(FIXED_SIM_DT, simClockRef.current);
          }
          return ticks;
        },

        getTelemetry: (): MesoQATelemetry => {
          let activeEntities = 0;
          let projectileCount = 0;
          const enemiesByType: Record<string, number> = {};

          try {
            const registry = ServiceLocator.getRegistry();
            activeEntities = registry.getStats().active;
            for (const entity of registry.getByTag(Tag.ENEMY)) {
              if (!entity.active || entity.hasTag(Tag.PROJECTILE)) continue;
              const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
              const key = identity?.variant || 'unknown';
              enemiesByType[key] = (enemiesByType[key] || 0) + 1;
            }
            for (const proj of registry.getByTag(Tag.PROJECTILE)) {
              if (proj.active) projectileCount++;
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

          const rawAvgMs = avgFrameMsRef.current > 0 ? avgFrameMsRef.current : 16.67;
          const avgFrameMs = Math.round(rawAvgMs * 10) / 10;
          const fps = Math.round((1000 / Math.max(1, rawAvgMs)) * 10) / 10;

          return {
            activeEntities,
            enemiesByType,
            projectileCount,
            stageTimer: scenarioInfo?.stageTimer ?? 0,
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
            fps,
            avgFrameMs,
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
          engineRef.current.update(delta, simClockRef.current);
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
