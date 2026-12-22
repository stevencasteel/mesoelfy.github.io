/**
 * Headless (node, no DOM/WebGL) engine harness that mirrors the Gauntlet capture setup:
 * 1600x900 viewport, orthographic zoom 40 (=> 40 x 22.5 world units), the five OS panels at their
 * desktop layout, and the same EngineQA operations window.__MESO_QA__ exposes.
 */
import { EngineFactory } from '@/engine/services/EngineFactory';
import { GameEngineCore } from '@/engine/services/GameEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { createEngineQA, EngineQA } from '@/engine/services/EngineQA';
import { InputSystem } from '@/engine/systems/InputSystem';
import { InteractionSystem } from '@/engine/systems/InteractionSystem';
import { PanelRegistrySystem } from '@/engine/systems/PanelRegistrySystem';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents, GameEventPayloads } from '@/engine/signals/GameEvents';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { PanelId } from '@/engine/config/PanelConfig';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { ViewportHelper } from '@/engine/math/ViewportHelper';

export const SCREEN = { width: 1600, height: 900 } as const;
export const WORLD = { width: 40, height: 22.5 } as const;

/** Where the five windows dock at 1600x900: two side columns and one bottom strip; the middle is the arena. */
export const PANEL_LAYOUT_PX: Record<PanelId, { left: number; top: number; width: number; height: number }> = {
  [PanelId.IDENTITY]: { left: 16, top: 68, width: 304, height: 565 },
  [PanelId.SOCIAL]: { left: 16, top: 649, width: 304, height: 235 },
  [PanelId.FEED]: { left: 430, top: 740, width: 740, height: 144 },
  [PanelId.ART]: { left: 1280, top: 68, width: 304, height: 464 },
  [PanelId.VIDEO]: { left: 1280, top: 548, width: 304, height: 336 },
};

const makeFakeElement = (rect: { left: number; top: number; width: number; height: number }) =>
  ({
    style: { transform: '' },
    getBoundingClientRect: () => ({
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }),
  }) as unknown as HTMLElement;

export const pxToWorld = (px: number, py: number) => ({
  x: (px / SCREEN.width) * WORLD.width - WORLD.width / 2,
  y: -((py / SCREEN.height) * WORLD.height - WORLD.height / 2),
});

export interface DebugFlags {
  godMode: boolean;
  panelGodMode: boolean;
  peaceMode: boolean;
}

export interface HeadlessEngine {
  engine: GameEngineCore;
  /** The same events the UI's run store emits. */
  start: () => void;
  stop: () => void;
  next: (upgrade: string) => void;
  /** Live hostiles (not projectiles, not friendly drones). */
  hostiles: () => Array<{ id: number; variant: string; x: number; y: number }>;
  /** Destroys every hostile through the real kill path. */
  killAll: () => void;
  qa: EngineQA;
  /** Same debug flags the OS debug console toggles (persist across restoreArena like the store). */
  setFlags: (flags: Partial<DebugFlags>) => void;
  /** Place the cursor (and therefore the ship) at a viewport fraction, like page.mouse.move(). */
  moveMouse: (fx: number, fy: number) => void;
  pressOverdriveKey: () => void;
  /** Captured slow-bus events (type + payload) since the last clearLog(). */
  log: Array<{ type: GameEvents; payload: unknown }>;
  clearLog: () => void;
  dispose: () => void;
}

const LOGGED_EVENTS: GameEvents[] = [
  GameEvents.SCENARIO_CHANGED,
  GameEvents.BOSS_SPAWNED,
  GameEvents.BOSS_PHASE_CHANGED,
  GameEvents.BOSS_DEFEATED,
  GameEvents.SECTOR_CLEARED,
  GameEvents.PLAYER_HIT,
  GameEvents.PLAYER_DIED,
  GameEvents.PANEL_HIJACKED,
  GameEvents.PANEL_PURGED,
  GameEvents.PANEL_OVERCLOCKED,
  GameEvents.OVERDRIVE_ACTIVATED,
  GameEvents.OVERDRIVE_ENDED,
  GameEvents.SECTOR_CLIMAX,
  GameEvents.THREAT_LEVEL_UP,
  GameEvents.ENEMY_SPAWNED,
  GameEvents.WAVE_CLEARED,
  GameEvents.RUN_WON,
  GameEvents.GAME_OVER,
  GameEvents.PANEL_DESTROYED,
  GameEvents.PANEL_RESTORED,
];

/** Render-phase systems (camera shake) poke CSS variables on <html>; give them an inert target. */
const ensureDocumentStub = () => {
  const g = globalThis as unknown as { document?: unknown };
  if (typeof g.document !== 'undefined') return;
  const style = { setProperty: () => {}, removeProperty: () => {}, getPropertyValue: () => '' };
  g.document = { documentElement: { style }, body: { style }, getElementById: () => null };
};

export function createHeadlessEngine(): HeadlessEngine {
  ensureDocumentStub();
  const engine = EngineFactory.create();
  engine.updateViewport(WORLD.width, WORLD.height, SCREEN.width, SCREEN.height);
  ViewportHelper.update(WORLD.width, WORLD.height, SCREEN.width, SCREEN.height);

  // Same CMD bridge the React layer installs (useEngineStoreBridge)
  const unsubs: Array<() => void> = [
    GameEventBus.subscribe(GameEvents.CMD_REGISTER_PANEL, (p) => useGameStore.getState().registerPanel(p.id, p.element)),
    GameEventBus.subscribe(GameEvents.CMD_UNREGISTER_PANEL, (p) => useGameStore.getState().unregisterPanel(p.id)),
    GameEventBus.subscribe(GameEvents.CMD_DAMAGE_PANEL, (p) => useGameStore.getState().damagePanel(p.id, p.amount, p.options)),
    GameEventBus.subscribe(GameEvents.CMD_HEAL_PANEL, (p) => useGameStore.getState().healPanel(p.id, p.amount, p.sourceX)),
    GameEventBus.subscribe(GameEvents.CMD_DECAY_PANEL, (p) => useGameStore.getState().decayPanel(p.id, p.amount)),
    GameEventBus.subscribe(GameEvents.CMD_DESTROY_ALL_PANELS, () => useGameStore.getState().destroyAllPanels()),
    // Level-up => +1 upgrade point (same as useEngineStoreBridge)
    GameEventBus.subscribe(GameEvents.THREAT_LEVEL_UP, () =>
      useGameStore.setState((st) => ({ upgradePoints: st.upgradePoints + 1 }))
    ),
  ];

  const log: HeadlessEngine['log'] = [];
  for (const type of LOGGED_EVENTS) {
    unsubs.push(
      GameEventBus.subscribe(type, (payload: GameEventPayloads[typeof type]) => {
        log.push({ type, payload });
      })
    );
  }

  const flags: DebugFlags = { godMode: false, panelGodMode: false, peaceMode: false };
  const syncGlobal = () =>
    GameEventBus.emit(GameEvents.GLOBAL_STATE_SYNC, {
      bootState: 'active',
      isZenMode: false,
      graphicsMode: 'HIGH',
      debugFlags: { ...flags, timeScale: 1 },
      weaponState: {
        spitter: useGameStore.getState().spitter,
        sniffer: useGameStore.getState().sniffer,
      },
    });
  // Weapon upgrades reach the engine the same way the React bridge delivers them
  unsubs.push(
    useGameStore.subscribe((state, prev) => {
      if (state.spitter !== prev.spitter || state.sniffer !== prev.sniffer) syncGlobal();
    })
  );

  useGameStore.getState().startGame();
  syncGlobal();
  engine.setEngineState({ isPaused: false, isWarmingUp: false, timeScale: 1 });

  const panelSys = ServiceLocator.getSystem<PanelRegistrySystem>('PanelRegistrySystem');
  for (const id of Object.values(PanelId)) {
    panelSys.register(id, makeFakeElement(PANEL_LAYOUT_PX[id]));
  }

  // IDENTITY_CORE reboot crystal (~120px ring centred in the identity panel's upper half)
  const crystal = pxToWorld(168, 260);
  const crystalW = (120 / SCREEN.width) * WORLD.width;
  ServiceLocator.getSystem<InteractionSystem>('InteractionSystem').registerZone('crystal', {
    id: 'crystal',
    x: crystal.x,
    y: crystal.y,
    width: crystalW,
    height: crystalW,
    left: crystal.x - crystalW / 2,
    right: crystal.x + crystalW / 2,
    top: crystal.y + crystalW / 2,
    bottom: crystal.y - crystalW / 2,
  });

  const clock = { current: 0 };
  const qa = createEngineQA({ getEngine: () => engine, clock, onArenaRestored: syncGlobal });
  const input = ServiceLocator.getInputService() as InputSystem;

  const hostiles: HeadlessEngine['hostiles'] = () => {
    const out: Array<{ id: number; variant: string; x: number; y: number }> = [];
    for (const e of engine.registry.getByTag(Tag.ENEMY)) {
      if (!e.active || e.hasTag(Tag.PROJECTILE)) continue;
      const variant = e.getComponent<IdentityData>(ComponentType.Identity)?.variant ?? '';
      if (variant === 'daemon') continue;
      const t = e.getComponent<TransformData>(ComponentType.Transform);
      out.push({ id: e.id as number, variant, x: t?.x ?? 0, y: t?.y ?? 0 });
    }
    return out;
  };

  return {
    engine,
    qa,
    start: () => GameEventBus.emit(GameEvents.RUN_START, null),
    stop: () => GameEventBus.emit(GameEvents.RUN_STOP, null),
    next: (upgrade) => GameEventBus.emit(GameEvents.RUN_NEXT_WAVE, { upgrade }),
    hostiles,
    killAll: () => {
      for (const h of hostiles()) {
        engine.registry.destroyEntity(h.id);
        GameEventBus.emit(GameEvents.ENEMY_DESTROYED, { id: h.id, type: h.variant, x: h.x, y: h.y });
      }
    },
    setFlags: (next) => {
      Object.assign(flags, next);
      syncGlobal();
    },
    moveMouse: (fx, fy) => {
      const p = pxToWorld(fx * SCREEN.width, fy * SCREEN.height);
      input.updateCursor(p.x, p.y);
    },
    pressOverdriveKey: () => input.requestOverdrive(),
    log,
    clearLog: () => {
      log.length = 0;
    },
    dispose: () => {
      unsubs.forEach((u) => u());
      engine.teardown();
    },
  };
}
