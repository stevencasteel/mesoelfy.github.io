/**
 * Engine-side QA / debug operations behind window.__MESO_QA__ (wired up by ui/sim/GameDirector).
 *
 * Kept free of React so the exact same code paths the Gauntlet capture drives can be exercised
 * headlessly in vitest. Nothing in here special-cases gameplay: every operation goes through the
 * same systems real play uses (WaveSystem stage director, PanelBuffSystem overclocks, ...).
 */
import { GameEngineCore } from '@/engine/services/GameEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IGameSystem, IPanelSystem } from '@/engine/interfaces';
import { WaveSystem, CurrentScenarioInfo, listOfflinePanels } from '@/engine/systems/WaveSystem';
import { PANEL_BUFF_META, PanelBuffSystem } from '@/engine/systems/PanelBuffSystem';
import { HealthSystem } from '@/engine/systems/HealthSystem';
import { PlayerMovementSystem } from '@/engine/systems/PlayerMovementSystem';
import { PlayerAbilitySystem } from '@/engine/systems/PlayerAbilitySystem';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { PanelId } from '@/engine/config/PanelConfig';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { getScenarioByIndex, ScenarioId } from '@/engine/config/Scenarios';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { clearAllProjectileMeta } from '@/engine/handlers/combat/CombatHandlers';

export interface MesoQATelemetry {
  activeEntities: number;
  enemiesByType: Record<string, number>;
  projectileCount: number;
  stageTimer: number;
  score: number;
  combo: number;
  /** Threat level (LVL_xx on the IDENTITY_CORE ring). */
  level: number;
  /** Spendable upgrade points (store) - one per level-up, +2 per sector purge, minus spent. */
  upgradePoints: number;
  overdrive: number;
  overdriveActive: boolean;
  sector: number;
  scenario: ScenarioId;
  bossHp: number;
  bossMaxHp: number;
  bossPhase: number;
  systemIntegrity: number;
  playerHealth: number;
  playerMaxHealth: number;
  playerInvuln: number;
  playerReboot: number;
  panelHijacks: PanelId[];
  panelOverclocks: PanelId[];
  /** Live warning language at this instant (what a still shows before it can hurt you). */
  telegraphs: {
    /** Arrivals announced by a warning ring that have not materialized yet. */
    pendingSpawns: number;
    laserLocking: number;
    laserLocked: number;
    laserFiring: number;
    /** Non-lethal links (aegis shields, leech drains). */
    tethers: number;
  };
  fps: number;
  avgFrameMs: number;
}

export type EngineTelemetry = Omit<MesoQATelemetry, 'fps' | 'avgFrameMs'>;

export const ALL_PANEL_IDS: readonly PanelId[] = [
  PanelId.IDENTITY,
  PanelId.SOCIAL,
  PanelId.FEED,
  PanelId.ART,
  PanelId.VIDEO,
];

export const FIXED_SIM_DT = 1 / 60;

export interface EngineQAOptions {
  getEngine: () => GameEngineCore | null;
  /** Shared simulation clock (the R3F loop and stepSim must never run time backwards). */
  clock: { current: number };
  /** Called after restoreArena so the host can re-sync UI stores. */
  onArenaRestored?: () => void;
}

const trySystem = <T extends IGameSystem>(id: string): T | null => {
  try {
    return ServiceLocator.getSystem<T>(id);
  } catch {
    return null;
  }
};

export function createEngineQA(opts: EngineQAOptions) {
  const getWaveSystem = () => trySystem<WaveSystem>('WaveSystem');

  const jumpScenario = (id: string, immediate = false): CurrentScenarioInfo | null => {
    const waveSys = getWaveSystem();
    return waveSys ? waveSys.jumpToScenario(id, immediate) : null;
  };

  const spawnWaveTest = (type: string, count = 1, x?: number, y?: number): number[] => {
    const waveSys = getWaveSystem();
    return waveSys ? waveSys.spawnWaveTest(type, count, x, y) : [];
  };

  /** Finishes the current wave through the real kill path (scoring, clear beat, draft). */
  const clearWave = () => {
    const core = opts.getEngine();
    if (!core) return;
    getWaveSystem()?.skipSpawns();
    const doomed: Array<{ id: number; type: string; x: number; y: number }> = [];
    for (const e of core.registry.getByTag(Tag.ENEMY)) {
      if (!e.active || e.hasTag(Tag.PROJECTILE)) continue;
      const variant = e.getComponent<IdentityData>(ComponentType.Identity)?.variant;
      if (!variant || variant === EnemyTypes.DAEMON) continue;
      const t = e.getComponent<TransformData>(ComponentType.Transform);
      doomed.push({ id: e.id as number, type: variant, x: t?.x ?? 0, y: t?.y ?? 0 });
    }
    for (const d of doomed) {
      core.registry.destroyEntity(d.id);
      GameEventBus.emit(GameEvents.ENEMY_DESTROYED, d);
    }
  };

  /** Takes every window offline: the defeat condition. */
  const failRun = () => GameEventBus.emit(GameEvents.CMD_DESTROY_ALL_PANELS, null);

  const setOverdrive = (val: number) => {
    const clamped = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
    if (clamped <= 0) {
      trySystem<PlayerAbilitySystem>('PlayerAbilitySystem')?.endOverdrive(true);
    }
    GameStream.set('OVERDRIVE', clamped);
  };

  const setBossPhase = (phase: 1 | 2 | 3) => {
    const waveSys = getWaveSystem();
    if (!waveSys) return;
    const clamped = Math.max(1, Math.min(3, Math.round(phase))) as 1 | 2 | 3;
    waveSys.setBossPhase(clamped);
  };

  const grantUpgradePoints = (n = 1) => {
    const amount = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1;
    GameEventBus.emit(GameEvents.GRANT_UPGRADE_POINTS, { amount });
  };

  const triggerOverclock = (panelId: string): boolean => {
    const normalized = panelId.trim().toLowerCase();
    const matchedId = ALL_PANEL_IDS.find((id) => id.toLowerCase() === normalized);
    if (!matchedId) return false;
    const buffSys = trySystem<PanelBuffSystem>('PanelBuffSystem');
    if (!buffSys || !PANEL_BUFF_META[matchedId]) return false;
    buffSys.forceOverclock(matchedId);
    return true;
  };

  /**
   * Restores the arena to a clean, playable baseline: panels repaired, no hijacks/overclocks,
   * player alive at full HP with no lingering i-frames/reboot/overdrive, and (optionally) every
   * enemy, projectile, pending spawn and the boss removed WITHOUT counting any kills.
   *
   * Progression is never touched: level / XP / score / combo (engine) and upgrade points +
   * purchased upgrades (store) carry straight through, exactly as if the player had repaired
   * everything mid-run. Overclock re-arm cooldowns also persist (panels are repaired, the
   * overclock reactors are not recharged).
   */
  const restoreArena = (clearEnemies = false) => {
    const core = opts.getEngine();
    // Panels about to be brought back online (reported with PANELS_RESET below)
    const wasOffline = listOfflinePanels();

    const panelSys = trySystem<IPanelSystem & { reset?: () => void }>('PanelRegistrySystem');
    if (panelSys) {
      if (typeof panelSys.reset === 'function') panelSys.reset();
      panelSys.refreshAll();
    }
    for (const id of ALL_PANEL_IDS) {
      const upper = id.toUpperCase();
      GameStream.set(`PANEL_HIJACKED_${upper}` as StreamKey, 0);
      GameStream.set(`PANEL_OVERCLOCK_${upper}` as StreamKey, 0);
    }
    trySystem<PanelBuffSystem>('PanelBuffSystem')?.reset(true);

    // Abilities first: ends any surge (OVERDRIVE_ENDED) and dismisses its ghost daemons
    trySystem<PlayerAbilitySystem>('PlayerAbilitySystem')?.resetAbilities();

    if (clearEnemies && core) {
      getWaveSystem()?.clearArena();
      const doomed: number[] = [];
      for (const ent of core.registry.getByTag(Tag.ENEMY)) {
        if (ent.active) doomed.push(ent.id as number);
      }
      for (const ent of core.registry.getByTag(Tag.PROJECTILE)) {
        if (ent.active) doomed.push(ent.id as number);
      }
      // Temporary (Lifetime-bound) daemons from overclocks/surges; permanent orbitals stay
      for (const ent of core.registry.getByTag(Tag.PLAYER)) {
        if (!ent.active || !ent.hasComponent(ComponentType.Lifetime)) continue;
        const ident = ent.getComponent<IdentityData>(ComponentType.Identity);
        if (ident?.variant === EnemyTypes.DAEMON) doomed.push(ent.id as number);
      }
      for (const id of doomed) core.registry.destroyEntity(id);
      clearAllProjectileMeta();
      TelegraphBuffer.clearAll();
    }

    // Player vitals: the HealthSystem is the source of truth (the stream is a mirror)
    const health = trySystem<HealthSystem>('HealthSystem');
    health?.reset();
    trySystem<PlayerMovementSystem>('PlayerMovementSystem')?.reset();

    if (core) {
      for (const p of core.registry.getByTag(Tag.PLAYER)) {
        if (!p.active) continue;
        const ident = p.getComponent<IdentityData>(ComponentType.Identity);
        if (ident?.variant !== 'PLAYER') continue;
        const hp = p.getComponent<HealthData>(ComponentType.Health);
        if (hp) {
          hp.current = hp.max;
          hp.invincibilityTime = 0;
        }
        const st = p.getComponent<AIStateData>(ComponentType.State);
        if (st) st.current = AI_STATE.ACTIVE;
      }
    }

    const maxHp = health ? health.maxPlayerHealth : GameStream.get('PLAYER_MAX_HEALTH');
    GameStream.set('PLAYER_HEALTH', maxHp);
    GameStream.set('PLAYER_REBOOT', 0);
    GameStream.set('PLAYER_INVULN', 0);
    GameStream.set('OVERDRIVE_ACTIVE', 0);

    // Store side: repair every panel (silently: no overclock chain) and make sure a run is live.
    // Deliberately NOT startGame()/resetGame(): those wipe upgrade points and purchased upgrades.
    const store = useGameStore.getState();
    store.repairAllPanels();
    if (!store.isPlaying) useGameStore.setState({ isPlaying: true });
    // Every panel is online at 100 again: UI drops stale OFFLINE / DAMAGE / HIJACK alerts
    GameEventBus.emit(GameEvents.PANELS_RESET, { reason: 'ARENA_RESTORED', restored: wasOffline });
    opts.onArenaRestored?.();
  };

  const stepSim = (seconds: number): number => {
    const core = opts.getEngine();
    if (!core || !Number.isFinite(seconds) || seconds <= 0) return 0;
    const ticks = Math.max(1, Math.min(3600, Math.round(seconds * 60)));
    for (let i = 0; i < ticks; i++) {
      opts.clock.current += FIXED_SIM_DT;
      core.update(FIXED_SIM_DT, opts.clock.current);
    }
    return ticks;
  };

  const getTelemetry = (): EngineTelemetry => {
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
      if (GameStream.get(`PANEL_HIJACKED_${upper}` as StreamKey) > 0) panelHijacks.push(id);
      if (GameStream.get(`PANEL_OVERCLOCK_${upper}` as StreamKey) > 0) panelOverclocks.push(id);
    }

    const health = trySystem<HealthSystem>('HealthSystem');

    let laserLocking = 0;
    let laserLocked = 0;
    let laserFiring = 0;
    for (const b of TelegraphBuffer.beams) {
      if (b.phase === 'locking') laserLocking++;
      else if (b.phase === 'locked') laserLocked++;
      else laserFiring++;
    }

    return {
      activeEntities,
      enemiesByType,
      projectileCount,
      stageTimer: scenarioInfo?.stageTimer ?? 0,
      score: GameStream.get('SCORE'),
      combo: GameStream.get('COMBO'),
      level: GameStream.get('LEVEL'),
      upgradePoints: useGameStore.getState().upgradePoints,
      overdrive: GameStream.get('OVERDRIVE'),
      overdriveActive: GameStream.get('OVERDRIVE_ACTIVE') > 0,
      sector: GameStream.get('SECTOR'),
      scenario: scenarioInfo?.id ?? fallbackStage.id,
      bossHp: GameStream.get('BOSS_HP'),
      bossMaxHp: GameStream.get('BOSS_MAX_HP'),
      bossPhase: GameStream.get('BOSS_PHASE'),
      systemIntegrity: GameStream.get('SYSTEM_INTEGRITY'),
      // Read the source of truth directly so telemetry can never disagree with the engine
      playerHealth: health ? health.playerHealth : GameStream.get('PLAYER_HEALTH'),
      playerMaxHealth: health ? health.maxPlayerHealth : GameStream.get('PLAYER_MAX_HEALTH'),
      playerInvuln: health ? Math.round(health.hitInvulnTimer * 100) / 100 : GameStream.get('PLAYER_INVULN'),
      playerReboot: health ? health.playerRebootProgress : GameStream.get('PLAYER_REBOOT'),
      panelHijacks,
      panelOverclocks,
      telegraphs: {
        pendingSpawns: waveSys ? waveSys.getPendingSpawnCount() : 0,
        laserLocking,
        laserLocked,
        laserFiring,
        tethers: TelegraphBuffer.tethers.length,
      },
    };
  };

  return {
    jumpScenario,
    clearWave,
    failRun,
    spawnWaveTest,
    setOverdrive,
    setBossPhase,
    grantUpgradePoints,
    triggerOverclock,
    restoreArena,
    stepSim,
    getTelemetry,
  };
}

export type EngineQA = ReturnType<typeof createEngineQA>;
