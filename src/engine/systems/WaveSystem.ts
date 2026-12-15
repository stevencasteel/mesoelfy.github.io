import { IGameSystem, IEntitySpawner, IPanelSystem, IGameEventService, IEntityRegistry } from '@/engine/interfaces';
import { EnemyTypes, ArchetypeID } from '@/engine/config/Identifiers';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { GameEvents, GameEventPayloads } from '@/engine/signals/GameEvents';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { TelegraphBuffer, RingTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { Tag } from '@/engine/ecs/types';
import { Entity } from '@/engine/ecs/Entity';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { useGameStore } from '@/engine/state/game/useGameStore';
import type { HealthSystem } from '@/engine/systems/HealthSystem';
import type { PanelBuffSystem } from '@/engine/systems/PanelBuffSystem';
import {
  SECTOR_SCENARIOS,
  ScenarioId,
  ScenarioModifiers,
  ScenarioSpawnEvent,
  ScenarioStage,
  SectorScaling,
  SpawnFormation,
  MAX_ACTIVE_ENEMIES,
  STAGE_BREATHER_SECONDS,
  VICTORY_BREATHER_SECONDS,
  SPAWN_TELEGRAPH_SECONDS,
  MIN_SPAWN_TELEGRAPH_SECONDS,
  BOSS_TELEGRAPH_SECONDS,
  CAP_DEFER_SECONDS,
  BOSS_SPAWN_POS,
  SPAWN_WARNING_COLOR,
  getScenarioByIndex,
  getScenarioById,
  getSectorScaling,
} from '@/engine/config/Scenarios';
import {
  ArenaSafeRect,
  bossSilhouetteRadius,
  getArenaSafeRect,
  getBossRenderScale,
} from '@/engine/config/ArenaSafeArea';
import { PanelId } from '@/engine/config/PanelConfig';
import scenario from '@/engine/config/static/scenario.json';

interface QueuedSpawn {
  type: ArchetypeID;
  time: number;
  x: number;
  y: number;
  telegraphDuration: number;
  accentColor: string;
  isBoss: boolean;
}

interface PendingTelegraphedSpawn {
  type: ArchetypeID;
  x: number;
  y: number;
  elapsed: number;
  duration: number;
  radius: number;
  color: string;
  isBoss: boolean;
  /** Warning ring at the exact spawn point (owned by this pending spawn: no per-frame allocation). */
  ring: RingTelegraph;
  /** Boss only: fast inner counter-ring. */
  innerRing: RingTelegraph | null;
  /** Panel-latched opening drillers: initial facing (they skip the spawn tween). */
  panelDrillerRotation: number | null;
}

/** Options for an AI-requested (e.g. Overlord escort) telegraphed spawn. */
export interface TelegraphedSpawnRequest {
  duration?: number;
  color?: string;
}

// ---------------------------------------------------------------------------
// Arrival placement (Round 4): every warning ring is drawn fully inside the arena safe area (below
// the HUD header, above the footer log, inside the side edges), simultaneous rings never stack, and
// no ring sits on the Overlord's silhouette.
// ---------------------------------------------------------------------------
/** Minimum centre distance between simultaneously pending arrival rings (world units). */
export const SPAWN_RING_SPACING = 2.4;
/** The renderer draws portal rings at this multiple of their radius. */
export const SPAWN_RING_DRAW_SCALE = 1.18;
/** Extra clearance between a drawn ring and the safe-area edge / the boss silhouette. */
const SPAWN_SAFE_MARGIN = 0.2;
/** Fan-out search: rings of candidates at k * SPAWN_RING_SPACING around the requested point. */
const FAN_RINGS = 4;
const FAN_DIRS = 12;
const FAN_COS = new Float32Array(FAN_DIRS * 2);
const FAN_SIN = new Float32Array(FAN_DIRS * 2);
for (let i = 0; i < FAN_DIRS * 2; i++) {
  // odd rings are rotated half a step so successive rings interleave
  const a = ((i % FAN_DIRS) + (i >= FAN_DIRS ? 0.5 : 0)) * ((Math.PI * 2) / FAN_DIRS);
  FAN_COS[i] = Math.cos(a);
  FAN_SIN[i] = Math.sin(a);
}
/** Clearance between a ring and the Overlord silhouette (it may change course while the ring is up). */
const BOSS_KEEPOUT_MARGIN = 1.4; // headroom for boss drift toward its next hover point during a ring's telegraph
/** How far ahead (world units) the boss keep-out follows the Overlord's current heading. */
const BOSS_KEEPOUT_LOOKAHEAD = 4.0;
/** Panel-latched drillers slide along their panel edge first (up to this many steps each way). */
const EDGE_SLIDE_STEPS = 4;

/** Arrival warp: a light shockwave where an enemy materializes (floor + distortion ripple). */
const ARRIVAL_RIPPLE_RADIUS = 6.0;
const ARRIVAL_RIPPLE_INTENSITY = 0.5;

const SAFE_RECT: ArenaSafeRect = { left: 0, right: 0, top: 0, bottom: 0 };
/** Reused SHOCKWAVE payload (subscribers read it synchronously). */
const ARRIVAL_SHOCK = { x: 0, y: 0, radius: ARRIVAL_RIPPLE_RADIUS, color: '#FFFFFF', intensity: ARRIVAL_RIPPLE_INTENSITY };

export interface CurrentScenarioInfo {
  sector: number;
  stageIndex: number;
  id: ScenarioId;
  label: string;
  modifierLabel: string;
  accentColor: string;
  modifiers: ScenarioModifiers;
  stageTimer: number;
  duration: number | null;
  inBreather: boolean;
  breatherRemaining: number;
  isBossStage: boolean;
  activeBossId: number | null;
  scaling: SectorScaling;
}

const VALID_ENEMY_TYPES = new Set<string>(Object.values(EnemyTypes));

const BOSS_PHASE_HP_RATIO: Record<1 | 2 | 3, number> = {
  1: 1.0,
  2: 0.65,
  3: 0.3,
};

const DEFAULT_BOSS_BASE_HP = 360;
/**
 * The Overlord's hull is reinforced on top of its archetype HP: with threat-level multi-stream
 * auto-fire (and player fire passing through its orb patterns) the core needs ~1.5x the pool to
 * remain a ~25s three-phase climax instead of melting in its opening phase.
 */
const BOSS_HP_MULT = 1.5;

/** Single canonical boss name used by every log / HUD surface. */
export const BOSS_DISPLAY_NAME = 'OVERLORD_CORE';

/** Canonical feed line for the boss-stage restore (GameEvents.SECTOR_CLIMAX payload label). */
export const SECTOR_CLIMAX_LABEL = '[SYS] SECTOR CLIMAX // HULL & PANELS RESTORED';

/** opposing_corners deal order: TL, BR, TR, BL (each consecutive pair sits on opposite corners). */
const CORNER_SX = [-1, 1, 1, -1] as const;
const CORNER_SY = [1, -1, 1, -1] as const;

const ALL_PANEL_IDS: readonly PanelId[] = [PanelId.IDENTITY, PanelId.SOCIAL, PanelId.FEED, PanelId.ART, PanelId.VIDEO];

/** Panels currently OFFLINE (dead stream), e.g. right before a wholesale repair. */
export const listOfflinePanels = (): PanelId[] => {
  const out: PanelId[] = [];
  for (const id of ALL_PANEL_IDS) {
    if (GameStream.get(`PANEL_DEAD_${id.toUpperCase()}` as StreamKey) > 0) out.push(id);
  }
  return out;
};

export class WaveSystem implements IGameSystem {
  private sector = 1;
  private stageIndex = 0;
  private stageTimer = 0;
  private stageEventCursor = 0;
  private stageActive = false;
  private breatherTimer = 0;
  private pendingNextStageIndex: number | null = null;
  private pendingSectorAdvance = false;
  private totalElapsed = 0;

  private activeBossId: number | null = null;
  private formationToggle = 0;
  private cornerBase = 0;
  /** sector * 100 + stage index of the last SCENARIO_CHANGED (-1 = nothing announced this run). */
  private lastAnnouncedStageKey = -1;

  private spawnQueue: QueuedSpawn[] = [];
  private telegraphedSpawns: PendingTelegraphedSpawn[] = [];
  private scenarioInit = false;
  private hasStressTested = false;

  private isZenMode = false;
  private isSandbox = false;
  private peaceMode = false;
  private unsubs: (() => void)[] = [];

  constructor(
    private spawner: IEntitySpawner,
    private panelSystem: IPanelSystem,
    private events: IGameEventService
  ) {
    this.reset();
    this.unsubs.push(this.events.subscribe(GameEvents.GAME_OVER, () => this.triggerStressTest()));
    this.unsubs.push(
      this.events.subscribe(GameEvents.ENEMY_DESTROYED, (payload) => this.handleEnemyDestroyed(payload))
    );
    this.unsubs.push(
      this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
        this.isZenMode = p.isZenMode;
        this.isSandbox = p.bootState === 'sandbox';
        this.peaceMode = p.debugFlags.peaceMode;
      })
    );
  }

  private reset() {
    this.sector = 1;
    this.stageIndex = 0;
    this.stageTimer = 0;
    this.stageEventCursor = 0;
    this.stageActive = false;
    this.breatherTimer = 0;
    this.pendingNextStageIndex = null;
    this.pendingSectorAdvance = false;
    this.totalElapsed = 0;
    this.activeBossId = null;
    this.formationToggle = 0;
    this.cornerBase = 0;
    this.lastAnnouncedStageKey = -1;
    this.spawnQueue = [];
    this.telegraphedSpawns = [];
    this.scenarioInit = false;
    this.hasStressTested = false;

    TelegraphBuffer.clearRings();
    GameStream.set('SECTOR', 1);
    GameStream.set('SCENARIO_INDEX', 0);
    GameStream.set('BOSS_HP', 0);
    GameStream.set('BOSS_MAX_HP', 0);
    GameStream.set('BOSS_PHASE', 0);
  }

  private getRegistry(): IEntityRegistry | null {
    try {
      return ServiceLocator.getRegistry();
    } catch {
      return null;
    }
  }

  private getCurrentScenario(): ScenarioStage {
    return getScenarioByIndex(this.stageIndex);
  }

  public getActiveModifiers(): ScenarioModifiers {
    return this.getCurrentScenario().modifiers;
  }

  public getSectorScaling(): SectorScaling {
    return getSectorScaling(this.sector);
  }

  public getCurrentScenarioInfo(): CurrentScenarioInfo {
    const stage = this.getCurrentScenario();
    return {
      sector: this.sector,
      stageIndex: stage.index,
      id: stage.id,
      label: stage.label,
      modifierLabel: stage.modifierLabel,
      accentColor: stage.accentColor,
      modifiers: stage.modifiers,
      stageTimer: this.stageTimer,
      duration: stage.duration,
      inBreather: this.breatherTimer > 0,
      breatherRemaining: Math.max(0, this.breatherTimer),
      isBossStage: stage.isBossStage,
      activeBossId: this.activeBossId,
      scaling: this.getSectorScaling(),
    };
  }

  public jumpToScenario(scenarioId: string, immediate = false): CurrentScenarioInfo | null {
    const target = getScenarioById(scenarioId);
    if (!target) {
      console.warn(`[WaveSystem] Unknown scenario ID: ${scenarioId}`);
      return null;
    }

    this.spawnQueue = [];
    this.telegraphedSpawns = [];
    TelegraphBuffer.clearRings();
    this.breatherTimer = 0;
    this.pendingNextStageIndex = null;
    this.scenarioInit = true;

    // Clean up any existing boss entity when switching scenarios explicitly
    this.clearExistingBoss();
    this.startStage(target.index);

    // Immediately flush opening events (at <= 0.25) so scenario switches deliver instant spectacle
    while (this.stageEventCursor < target.events.length) {
      const nextEvent = target.events[this.stageEventCursor];
      if (nextEvent.at > 0.25) break;

      if (nextEvent.type === EnemyTypes.BOSS_OVERLORD) {
        const bx = nextEvent.fixedPos?.x ?? BOSS_SPAWN_POS.x;
        const by = nextEvent.fixedPos?.y ?? BOSS_SPAWN_POS.y;
        if (immediate) {
          const boss = this.materializeBoss(bx, by);
          this.snapBossActive(boss);
        } else {
          this.queueTelegraphedSpawn(EnemyTypes.BOSS_OVERLORD, bx, by, BOSS_TELEGRAPH_SECONDS, SPAWN_WARNING_COLOR, true);
        }
      } else {
        this.queueScenarioEvent(nextEvent, target.accentColor);
      }
      this.stageEventCursor++;
    }

    this.processSpawnQueue();
    return this.getCurrentScenarioInfo();
  }

  private snapBossActive(boss: Entity): void {
    const aiState = boss.getComponent<AIStateData>(ComponentType.State);
    if (aiState) {
      aiState.current = AI_STATE.ACTIVE;
    }
    const effect = boss.getComponent<RenderEffect>(ComponentType.RenderEffect);
    if (effect) {
      effect.spawnProgress = 1.0;
      effect.spawnVelocity = 0;
    }
  }

  public spawnWaveTest(type: string, count: number, x?: number, y?: number): number[] {
    const normalized = type.toLowerCase();
    const resolvedType = VALID_ENEMY_TYPES.has(normalized) ? (normalized as ArchetypeID) : (type as ArchetypeID);
    const safeCount = Math.max(1, Math.min(Math.floor(count || 1), MAX_ACTIVE_ENEMIES));
    const spawnedIds: number[] = [];

    for (let i = 0; i < safeCount; i++) {
      let sx: number;
      let sy: number;

      if (x !== undefined && y !== undefined) {
        if (safeCount === 1) {
          sx = x;
          sy = y;
        } else {
          const angle = (i / safeCount) * Math.PI * 2;
          const spread = Math.min(2.2, 0.7 + safeCount * 0.12);
          sx = x + Math.cos(angle) * spread;
          sy = y + Math.sin(angle) * spread;
        }
      } else if (resolvedType === EnemyTypes.BOSS_OVERLORD) {
        sx = BOSS_SPAWN_POS.x;
        sy = BOSS_SPAWN_POS.y;
      } else {
        const pos = this.computeFormationPosition('opposing_corners', i, safeCount);
        sx = pos.x;
        sy = pos.y;
      }

      const entity = this.materializeEnemy(resolvedType, sx, sy);
      if (!spawnedIds.includes(entity.id as number)) spawnedIds.push(entity.id as number);
    }

    return spawnedIds;
  }

  /**
   * QA/debug: force the live boss into a phase. If no boss is alive this enters the boss stage
   * (so the scenario always reads BOSS_OVERLORD while a boss exists) and materializes it.
   * The phase change itself is applied - and logged exactly once - by BossOverlordLogic on its
   * next tick, exactly like a natural HP-threshold transition.
   */
  public setBossPhase(phase: 1 | 2 | 3): void {
    const clampedPhase = (Math.max(1, Math.min(3, Math.round(phase))) as 1 | 2 | 3);
    let boss = this.findActiveBossEntity();

    if (!boss) {
      this.jumpToScenario('BOSS_OVERLORD', true);
      boss = this.findActiveBossEntity();
      if (!boss) return;
    }

    this.snapBossActive(boss);

    const aiState = boss.getComponent<AIStateData>(ComponentType.State);
    if (aiState) {
      aiState.data.bossPhase = clampedPhase;
      aiState.treeState.invulnFloorHp = 0;
    }

    const health = boss.getComponent<HealthData>(ComponentType.Health);
    if (health && health.max > 0) {
      const targetHp = Math.max(1, Math.round(health.max * BOSS_PHASE_HP_RATIO[clampedPhase]));
      health.current = targetHp;
      health.invincibilityTime = 0;
      GameStream.set('BOSS_MAX_HP', health.max);
      GameStream.set('BOSS_HP', targetHp);
    }
  }

  /**
   * QA/debug arena wipe support: drops every queued/telegraphed spawn and removes the boss
   * WITHOUT counting it as a defeat. The current stage keeps running.
   */
  public clearArena(): void {
    this.spawnQueue = [];
    this.telegraphedSpawns = [];
    TelegraphBuffer.clearRings();
    this.clearExistingBoss();
  }

  public isBossAlive(): boolean {
    return this.findActiveBossEntity() !== null;
  }

  update(delta: number, _time: number): void {
    TelegraphBuffer.clearRings();

    if (this.isZenMode || this.isSandbox) return;
    if (this.panelSystem.systemIntegrity <= 0) return;

    if (!this.scenarioInit) {
      const panels = this.panelSystem.getAllPanels();
      const ready = panels.some((p) => p.width > 0);
      if (ready) {
        this.runScenario(panels);
        this.scenarioInit = true;
        this.startStage(0);
      } else {
        return;
      }
    }

    this.totalElapsed += delta;
    const bossAlive = this.syncActiveBoss();
    if (bossAlive) this.enforceBossStageInvariant();
    this.applySectorSpeedScaling(delta);
    this.updateTelegraphedSpawns(delta);

    if (this.peaceMode) return;

    if (this.breatherTimer > 0) {
      this.breatherTimer -= delta;
      if (this.breatherTimer <= 0 && this.pendingNextStageIndex !== null) {
        const nextStage = this.pendingNextStageIndex;
        this.breatherTimer = 0;
        this.pendingNextStageIndex = null;
        this.startStage(nextStage);
      }
    } else if (this.stageActive) {
      this.stageTimer += delta;
      this.checkStageTimeline();
      this.processSpawnQueue();

      const stage = this.getCurrentScenario();
      if (!stage.isBossStage && stage.duration !== null && this.stageTimer >= stage.duration) {
        this.stageActive = false;
        this.breatherTimer = STAGE_BREATHER_SECONDS;
        this.pendingNextStageIndex = Math.min(SECTOR_SCENARIOS.length - 1, this.stageIndex + 1);
      } else if (stage.isBossStage) {
        this.ensureBossPresence();
      }
    }

    // Dead-panel breach spawns pause while the Overlord holds the arena (it summons its own adds)
    if (!bossAlive) this.handleBreaches(delta);
  }

  /**
   * Invariant: while a boss is alive the director stays on the boss stage — no breather,
   * no pending stage advance, no scenario swap.
   */
  private enforceBossStageInvariant(): void {
    if (this.breatherTimer > 0 || this.pendingNextStageIndex !== null) {
      this.breatherTimer = 0;
      this.pendingNextStageIndex = null;
    }
    const stage = this.getCurrentScenario();
    if (!stage.isBossStage) {
      const bossStage = getScenarioById('BOSS_OVERLORD');
      if (bossStage) {
        this.startStage(bossStage.index);
        // The boss is already here: skip the stage's boss-spawn event
        this.skipBossEventsInTimeline();
      }
    }
    this.stageActive = true;
  }

  private skipBossEventsInTimeline(): void {
    const stage = this.getCurrentScenario();
    while (
      this.stageEventCursor < stage.events.length &&
      stage.events[this.stageEventCursor].type === EnemyTypes.BOSS_OVERLORD
    ) {
      this.stageEventCursor++;
    }
  }

  /**
   * Boss stage with no boss alive or pending and no recorded kill (e.g. the arena was wiped):
   * re-summon the Overlord through the normal telegraph instead of soft-locking the stage.
   */
  private ensureBossPresence(): void {
    if (this.activeBossId !== null) return;
    const stage = this.getCurrentScenario();
    for (let i = this.stageEventCursor; i < stage.events.length; i++) {
      if (stage.events[i].type === EnemyTypes.BOSS_OVERLORD) return; // still scheduled
    }
    for (let i = 0; i < this.spawnQueue.length; i++) {
      if (this.spawnQueue[i].isBoss) return;
    }
    for (let i = 0; i < this.telegraphedSpawns.length; i++) {
      if (this.telegraphedSpawns[i].isBoss) return;
    }
    this.queueTelegraphedSpawn(
      EnemyTypes.BOSS_OVERLORD,
      BOSS_SPAWN_POS.x,
      BOSS_SPAWN_POS.y,
      BOSS_TELEGRAPH_SECONDS,
      SPAWN_WARNING_COLOR,
      true
    );
  }

  private startStage(index: number): void {
    if (this.pendingSectorAdvance) {
      this.pendingSectorAdvance = false;
      this.sector += 1;
    }
    const stage = getScenarioByIndex(index);
    this.stageIndex = stage.index;
    this.stageTimer = 0;
    this.stageEventCursor = 0;
    this.stageActive = true;
    this.spawnQueue = [];

    GameStream.set('SECTOR', this.sector);
    GameStream.set('SCENARIO_INDEX', stage.index);

    // One announcement per stage: re-entering the stage that is already running (e.g. a scenario
    // jump onto the current breach) restarts its timeline without logging the breach a second time.
    const stageKey = this.sector * 100 + stage.index;
    if (stageKey === this.lastAnnouncedStageKey) return;
    this.lastAnnouncedStageKey = stageKey;

    this.events.emit(GameEvents.SCENARIO_CHANGED, {
      id: stage.id,
      index: stage.index,
      label: stage.label,
      modifierLabel: stage.modifierLabel,
      accentColor: stage.accentColor,
      sector: this.sector,
    });

    if (stage.isBossStage) this.runSectorClimaxProtocol();
  }

  /**
   * Boss-stage opener (natural hand-over and scenario jumps alike): the Overlord fight always
   * starts from a full hull and five intact, un-hijacked panels, and that reset is announced.
   */
  private runSectorClimaxProtocol(): void {
    const health = this.trySystem<HealthSystem>('HealthSystem');
    if (health) {
      health.restoreHull();
      GameStream.set('PLAYER_HEALTH', health.playerHealth);
    }
    this.trySystem<PanelBuffSystem>('PanelBuffSystem')?.purgeAllHijacks();
    const wasOffline = listOfflinePanels();
    useGameStore.getState().repairAllPanels();
    // UI drops any stale panel alert (OFFLINE / TAKING DAMAGE / HIJACKED) before the climax line
    this.events.emit(GameEvents.PANELS_RESET, { reason: 'SECTOR_CLIMAX', restored: wasOffline });

    this.events.emit(GameEvents.LOG_DEBUG, { msg: SECTOR_CLIMAX_LABEL, source: 'WaveSystem' });
    this.events.emit(GameEvents.SECTOR_CLIMAX, { sector: this.sector, label: SECTOR_CLIMAX_LABEL });
  }

  private trySystem<T extends IGameSystem>(id: string): T | null {
    try {
      return ServiceLocator.getSystem<T>(id);
    } catch {
      return null;
    }
  }

  private checkStageTimeline(): void {
    const stage = this.getCurrentScenario();
    while (this.stageEventCursor < stage.events.length) {
      const nextEvent = stage.events[this.stageEventCursor];
      if (this.stageTimer < nextEvent.at) break;
      this.queueScenarioEvent(nextEvent, stage.accentColor);
      this.stageEventCursor++;
    }
  }

  private queueScenarioEvent(event: ScenarioSpawnEvent, _stageAccent: string): void {
    const scaling = this.getSectorScaling();
    const isBoss = event.type === EnemyTypes.BOSS_OVERLORD;
    const rawCount =
      event.scaleWithSector === false || isBoss
        ? event.count
        : Math.max(1, Math.round(event.count * scaling.spawnCountMult));

    // Every arrival is telegraphed (no formation / event may opt out)
    const telegraphDuration = Math.max(
      MIN_SPAWN_TELEGRAPH_SECONDS,
      event.telegraphDuration ?? (isBoss ? BOSS_TELEGRAPH_SECONDS : SPAWN_TELEGRAPH_SECONDS)
    );

    for (let i = 0; i < rawCount; i++) {
      const pos = event.fixedPos
        ? { x: event.fixedPos.x, y: event.fixedPos.y }
        : this.computeFormationPosition(event.formation, i, rawCount);

      this.spawnQueue.push({
        type: event.type,
        time: this.stageTimer + i * event.interval,
        x: pos.x,
        y: pos.y,
        telegraphDuration,
        // Warning grammar: every arrival ring is white-outline + red fill, never the stage accent
        accentColor: SPAWN_WARNING_COLOR,
        isBoss,
      });
    }
  }

  private countPendingNonBossTelegraphs(): number {
    let n = 0;
    for (let i = 0; i < this.telegraphedSpawns.length; i++) {
      if (!this.telegraphedSpawns[i].isBoss) n++;
    }
    return n;
  }

  private processSpawnQueue(): void {
    const activeCount = this.getActiveEnemyCount();
    let pendingNonBossTelegraphs = this.countPendingNonBossTelegraphs();

    // Oldest first, so a burst's warnings appear in the order its members will arrive
    let w = 0;
    for (let i = 0; i < this.spawnQueue.length; i++) {
      const item = this.spawnQueue[i];
      if (this.stageTimer >= item.time) {
        if (!item.isBoss && activeCount + pendingNonBossTelegraphs >= MAX_ACTIVE_ENEMIES) {
          item.time = this.stageTimer + CAP_DEFER_SECONDS;
        } else {
          this.queueTelegraphedSpawn(
            item.type,
            item.x,
            item.y,
            item.telegraphDuration,
            item.accentColor,
            item.isBoss
          );
          if (!item.isBoss) pendingNonBossTelegraphs++;
          continue; // consumed
        }
      }
      this.spawnQueue[w++] = item;
    }
    this.spawnQueue.length = w;
  }

  /**
   * Telegraphed spawn requested by an enemy AI (the Overlord's escorts / adds). Goes through the
   * same warning-ring pipeline as every scenario arrival.
   */
  public requestTelegraphedSpawn(type: ArchetypeID, x: number, y: number, opts?: TelegraphedSpawnRequest): boolean {
    // The stage director is idle in zen / sandbox: the caller spawns directly there
    if (type === EnemyTypes.BOSS_OVERLORD || this.isZenMode || this.isSandbox) return false;
    this.queueTelegraphedSpawn(
      type,
      x,
      y,
      opts?.duration ?? SPAWN_TELEGRAPH_SECONDS,
      opts?.color ?? SPAWN_WARNING_COLOR,
      false
    );
    return true;
  }

  /** Pending (telegraphed, not yet materialized) arrivals, for QA / tests. */
  public getPendingSpawnCount(): number {
    return this.telegraphedSpawns.length;
  }

  /**
   * Announces an arrival with a warning ring at its spawn point. Non-boss arrivals are placed via
   * placeArrival(): inside the arena safe area, >= SPAWN_RING_SPACING from every other pending ring
   * and off the Overlord's silhouette (the ring and the materialization share the final point).
   * `tangentX/Y` (unit) lets panel-latched drillers slide along their panel edge first.
   */
  private queueTelegraphedSpawn(
    type: ArchetypeID,
    x: number,
    y: number,
    duration: number,
    color: string,
    isBoss: boolean,
    tangentX = 0,
    tangentY = 0
  ): PendingTelegraphedSpawn | null {
    if (isBoss) {
      // Exactly one boss: never telegraph a second one while one is alive or already incoming
      if (this.findActiveBossEntity()) return null;
      for (let i = 0; i < this.telegraphedSpawns.length; i++) {
        if (this.telegraphedSpawns[i].isBoss) return null;
      }
      this.events.emit(GameEvents.PLAY_SOUND, { key: 'loop_warning', x });
      this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.35 });
    }

    const radius = isBoss ? 2.4 : 0.85;
    if (!isBoss) {
      this.placeArrival(x, y, radius, tangentX, tangentY);
      x = this.placed.x;
      y = this.placed.y;
    }
    const pending: PendingTelegraphedSpawn = {
      type,
      x,
      y,
      elapsed: 0,
      duration: Math.max(MIN_SPAWN_TELEGRAPH_SECONDS, duration),
      radius,
      color,
      isBoss,
      ring: { x, y, radius, progress: 0, color, opacity: isBoss ? 0.92 : 0.82 },
      innerRing: isBoss ? { x, y, radius: radius * 0.58, progress: 0, color, opacity: 0.8 } : null,
      panelDrillerRotation: null,
    };
    this.telegraphedSpawns.push(pending);
    return pending;
  }

  /** Result of placeArrival (reused: no per-call allocation). */
  private placed = { x: 0, y: 0 };
  /** Boss keep-out capsule: the silhouette swept from its position now to where it heads next. */
  private keepOutActive = false;
  private keepOutX = 0;
  private keepOutY = 0;
  private keepOutX2 = 0;
  private keepOutY2 = 0;
  private keepOutR = 0;
  private keepOutNear = { x: 0, y: 0 };

  /**
   * Boss silhouette keep-out for a ring of `ringRadius` (live boss, else none). The Overlord keeps
   * moving while a ring is pending, so the keep-out is a capsule along its current heading over the
   * telegraph time (capped: a dash slam must not blank the whole arena).
   */
  private refreshBossKeepOut(ringRadius: number): void {
    this.keepOutActive = false;
    const boss = this.findActiveBossEntity();
    if (!boss) return;
    const t = boss.getComponent<TransformData>(ComponentType.Transform);
    if (!t) return;
    const m = boss.getComponent<MotionData>(ComponentType.Motion);
    let ahead = SPAWN_TELEGRAPH_SECONDS;
    if (m) {
      const sp = Math.hypot(m.vx, m.vy);
      if (sp * ahead > BOSS_KEEPOUT_LOOKAHEAD) ahead = BOSS_KEEPOUT_LOOKAHEAD / sp;
    }
    const phase = Math.max(1, GameStream.get('BOSS_PHASE'));
    this.keepOutActive = true;
    this.keepOutX = t.x;
    this.keepOutY = t.y;
    this.keepOutX2 = t.x + (m ? m.vx * ahead : 0);
    this.keepOutY2 = t.y + (m ? m.vy * ahead : 0);
    this.keepOutR =
      bossSilhouetteRadius(getBossRenderScale(phase)) + ringRadius * SPAWN_RING_DRAW_SCALE + BOSS_KEEPOUT_MARGIN;
  }

  /** Nearest point of the keep-out capsule's spine to (x, y) (written to keepOutNear). */
  private nearestKeepOut(x: number, y: number): { x: number; y: number } {
    const vx = this.keepOutX2 - this.keepOutX;
    const vy = this.keepOutY2 - this.keepOutY;
    const len2 = vx * vx + vy * vy;
    let k = len2 > 1e-8 ? ((x - this.keepOutX) * vx + (y - this.keepOutY) * vy) / len2 : 0;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    this.keepOutNear.x = this.keepOutX + vx * k;
    this.keepOutNear.y = this.keepOutY + vy * k;
    return this.keepOutNear;
  }

  /** Clamps (x, y) into SAFE_RECT and out of the boss keep-out; writes this.placed. */
  private constrainArrival(x: number, y: number): void {
    let cx = Math.max(SAFE_RECT.left, Math.min(SAFE_RECT.right, x));
    let cy = Math.max(SAFE_RECT.bottom, Math.min(SAFE_RECT.top, y));
    if (this.keepOutActive) {
      const near = this.nearestKeepOut(cx, cy);
      const dx = cx - near.x;
      const dy = cy - near.y;
      const d = Math.hypot(dx, dy);
      if (d < this.keepOutR) {
        // Push out of the silhouette (straight down if dead centre), then re-clamp
        const nx = d > 1e-4 ? dx / d : 0;
        const ny = d > 1e-4 ? dy / d : -1;
        cx = Math.max(SAFE_RECT.left, Math.min(SAFE_RECT.right, near.x + nx * this.keepOutR));
        cy = Math.max(SAFE_RECT.bottom, Math.min(SAFE_RECT.top, near.y + ny * this.keepOutR));

        // The re-clamp can drag the point back inside the keep-out when the boss sits near a safe-rect
        // edge. Walk around the keep-out circle (nearest angles to the push direction first) and take the
        // first point that is both inside the safe rect and clear of the silhouette.
        const back = this.nearestKeepOut(cx, cy);
        if (Math.hypot(cx - back.x, cy - back.y) < this.keepOutR) {
          const base = Math.atan2(ny, nx);
          const r = this.keepOutR + 1e-3;
          for (let step = 1; step <= 16; step++) {
            const k = Math.ceil(step / 2) * (step % 2 === 1 ? 1 : -1);
            const a = base + (k * Math.PI) / 8;
            const px = near.x + Math.cos(a) * r;
            const py = near.y + Math.sin(a) * r;
            if (px < SAFE_RECT.left || px > SAFE_RECT.right || py < SAFE_RECT.bottom || py > SAFE_RECT.top) continue;
            const chk = this.nearestKeepOut(px, py);
            if (Math.hypot(px - chk.x, py - chk.y) < this.keepOutR) continue;
            cx = px;
            cy = py;
            break;
          }
        }
      }
    }
    this.placed.x = cx;
    this.placed.y = cy;
  }

  /**
   * Clearance of a candidate point: min over pending rings of (distance - required spacing), where
   * a pending boss portal needs its own drawn radius cleared. >= 0 means no overlap.
   */
  private arrivalClearance(x: number, y: number, ringRadius: number): number {
    let worst = Infinity;
    for (let i = 0; i < this.telegraphedSpawns.length; i++) {
      const p = this.telegraphedSpawns[i];
      const need = p.isBoss
        ? (p.radius + ringRadius) * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN
        : SPAWN_RING_SPACING;
      const c = Math.hypot(p.x - x, p.y - y) - need;
      if (c < worst) worst = c;
    }
    if (this.keepOutActive) {
      const near = this.nearestKeepOut(x, y);
      const c = Math.hypot(x - near.x, y - near.y) - this.keepOutR;
      if (c < -1e-6) worst = Math.min(worst, c - 100); // inside the boss silhouette: last resort only
    }
    return worst;
  }

  /**
   * Picks the arrival point nearest to (x, y) that satisfies the safe area, the ring spacing and the
   * boss keep-out (fan-out search; falls back to the candidate with the most clearance).
   */
  private placeArrival(x: number, y: number, ringRadius: number, tangentX: number, tangentY: number): void {
    getArenaSafeRect(ringRadius * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN, SAFE_RECT);
    this.refreshBossKeepOut(ringRadius);

    const slide = tangentX !== 0 || tangentY !== 0 ? EDGE_SLIDE_STEPS * 2 : 0;
    const total = 1 + slide + FAN_RINGS * FAN_DIRS;
    let bestX = x;
    let bestY = y;
    let bestClear = -Infinity;
    for (let c = 0; c < total; c++) {
      let cx = x;
      let cy = y;
      if (c > 0 && c <= slide) {
        const k = Math.ceil(c / 2) * ((c & 1) === 1 ? 1 : -1) * SPAWN_RING_SPACING;
        cx = x + tangentX * k;
        cy = y + tangentY * k;
      } else if (c > slide) {
        const idx = c - 1 - slide;
        const ring = Math.floor(idx / FAN_DIRS) + 1;
        const dir = (idx % FAN_DIRS) + ((ring & 1) === 0 ? FAN_DIRS : 0);
        cx = x + FAN_COS[dir] * SPAWN_RING_SPACING * ring;
        cy = y + FAN_SIN[dir] * SPAWN_RING_SPACING * ring;
      }
      this.constrainArrival(cx, cy);
      const clear = this.arrivalClearance(this.placed.x, this.placed.y, ringRadius);
      if (clear >= 0) return; // this.placed already holds the winner
      if (clear > bestClear) {
        bestClear = clear;
        bestX = this.placed.x;
        bestY = this.placed.y;
      }
    }
    this.placed.x = bestX;
    this.placed.y = bestY;
  }

  private keepPendingOffBoss(pending: PendingTelegraphedSpawn): void {
    this.refreshBossKeepOut(pending.radius);
    if (!this.keepOutActive) return;
    const near = this.nearestKeepOut(pending.x, pending.y);
    if (Math.hypot(pending.x - near.x, pending.y - near.y) >= this.keepOutR) return;
    getArenaSafeRect(pending.radius * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN, SAFE_RECT);
    this.constrainArrival(pending.x, pending.y);
    pending.x = this.placed.x;
    pending.y = this.placed.y;
    // The arrival point changed: restart the warning so the full telegraph plays where it will spawn.
    pending.elapsed = 0;
    pending.ring.x = pending.x;
    pending.ring.y = pending.y;
    if (pending.innerRing) {
      pending.innerRing.x = pending.x;
      pending.innerRing.y = pending.y;
    }
  }

  private updateTelegraphedSpawns(delta: number): void {
    let activeCount = this.getActiveEnemyCount();
    // The boss materializes after the sweep: materializeBoss() rebuilds telegraphedSpawns
    let dueBoss: PendingTelegraphedSpawn | null = null;

    // `elapsed` = time the warning ring has actually been on screen: it is pushed first and only
    // then advanced, so an arrival materializes after >= `duration` of visible warning.
    for (let i = this.telegraphedSpawns.length - 1; i >= 0; i--) {
      const pending = this.telegraphedSpawns[i];

      // The Overlord keeps moving (and re-targets its hover point on phase changes) while a warning is
      // pending: if it drifts onto a ring, slide that ring back out of the keep-out so a warning never
      // sits on (or materializes inside) the boss silhouette.
      if (!pending.isBoss) this.keepPendingOffBoss(pending);

      if (pending.elapsed >= pending.duration - 1e-6) {
        if (!pending.isBoss && activeCount >= MAX_ACTIVE_ENEMIES) {
          pending.elapsed = Math.max(0, pending.duration - CAP_DEFER_SECONDS);
        } else {
          if (pending.isBoss) dueBoss = pending;
          else if (pending.panelDrillerRotation !== null) {
            this.materializePanelDriller(pending.x, pending.y, pending.panelDrillerRotation);
            this.emitArrivalRipple(pending.type, pending.x, pending.y);
            activeCount++;
          } else {
            this.materializeEnemy(pending.type, pending.x, pending.y);
            this.emitArrivalRipple(pending.type, pending.x, pending.y);
            activeCount++;
          }
          this.telegraphedSpawns.splice(i, 1);
          continue;
        }
      }

      const progress = Math.max(0, Math.min(1, pending.elapsed / pending.duration));
      pending.ring.progress = progress;
      TelegraphBuffer.pushRing(pending.ring);

      if (pending.innerRing) {
        pending.innerRing.progress = (progress * 2) % 1;
        TelegraphBuffer.pushRing(pending.innerRing);
      }
      pending.elapsed += delta;
    }

    if (dueBoss) this.materializeBoss(dueBoss.x, dueBoss.y);
  }

  /** Warp-in: the floor grid + arena distortion ripple out from every materialization. */
  private emitArrivalRipple(type: ArchetypeID, x: number, y: number): void {
    ARRIVAL_SHOCK.x = x;
    ARRIVAL_SHOCK.y = y;
    ARRIVAL_SHOCK.radius = ARRIVAL_RIPPLE_RADIUS;
    ARRIVAL_SHOCK.intensity = ARRIVAL_RIPPLE_INTENSITY;
    // The archetype's own hue (yellow belongs to the mitosis body: its warp-in flashes white instead,
    // so the floor never reads as a yellow / overclock-green grid)
    const body = ENEMIES[type as keyof typeof ENEMIES]?.visual.color ?? '#FFFFFF';
    ARRIVAL_SHOCK.color = type === EnemyTypes.MITOSIS || type === EnemyTypes.MITOSIS_SHARD ? '#FFFFFF' : body;
    this.events.emit(GameEvents.SHOCKWAVE, ARRIVAL_SHOCK);
  }

  private materializeEnemy(type: ArchetypeID, x: number, y: number): Entity {
    if (type === EnemyTypes.BOSS_OVERLORD) return this.materializeBoss(x, y);

    const entity = this.spawner.spawnEnemy(type, x, y);
    const scaling = this.getSectorScaling();

    const health = entity.getComponent<HealthData>(ComponentType.Health);
    if (health) {
      const scaledMax = Math.max(1, Math.round(health.max * scaling.enemyHpMult));
      health.max = scaledMax;
      health.current = scaledMax;
    }
    return entity;
  }

  /**
   * The only way a boss enters the world. Idempotent: if an Overlord is already alive it is
   * returned as-is, so a boss can never be doubled and BOSS_SPAWNED is logged once per boss.
   */
  private materializeBoss(x: number, y: number): Entity {
    const existing = this.findActiveBossEntity();
    if (existing) return existing;

    // Drop any other pending boss materializations
    this.telegraphedSpawns = this.telegraphedSpawns.filter((s) => !s.isBoss);
    this.spawnQueue = this.spawnQueue.filter((s) => !s.isBoss);

    const entity = this.spawner.spawnEnemy(EnemyTypes.BOSS_OVERLORD, x, y);
    const scaling = this.getSectorScaling();

    const health = entity.getComponent<HealthData>(ComponentType.Health);
    if (health) {
      const scaledMax = Math.max(1, Math.round(health.max * scaling.enemyHpMult * BOSS_HP_MULT));
      health.max = scaledMax;
      health.current = scaledMax;
    }

    const maxHp = health ? health.max : Math.round(DEFAULT_BOSS_BASE_HP * scaling.enemyHpMult * BOSS_HP_MULT);
    const currentHp = health ? health.current : maxHp;
    this.activeBossId = entity.id as number;

    const aiState = entity.getComponent<AIStateData>(ComponentType.State);
    if (aiState) {
      aiState.data.bossPhase = 1;
      // -1 => BossOverlordLogic announces PHASE I exactly once on its first tick
      aiState.treeState.appliedBossPhase = -1;
    }

    GameStream.set('BOSS_MAX_HP', maxHp);
    GameStream.set('BOSS_HP', currentHp);
    GameStream.set('BOSS_PHASE', 1);

    this.events.emit(GameEvents.BOSS_SPAWNED, {
      id: entity.id as number,
      maxHp,
      sector: this.sector,
      name: BOSS_DISPLAY_NAME,
    });

    // Entrance slam audio. The screen-wide SHOCKWAVE + shake are VFXSystem's BOSS_SPAWNED beat
    // (emitted once there, on the boss pose); the opening ring salvo is fired by
    // BossOverlordLogic the moment the core is live.
    this.events.emit(GameEvents.PLAY_SOUND, { key: 'fx_boss_phase', x });

    return entity;
  }

  private handleEnemyDestroyed(payload: GameEventPayloads[GameEvents.ENEMY_DESTROYED]): void {
    if (payload.type !== EnemyTypes.BOSS_OVERLORD) return;

    // Only a real kill of the tracked boss counts. Arena wipes / scenario jumps remove the boss
    // through clearExistingBoss() (no ENEMY_DESTROYED), so they can never advance the sector.
    if (this.activeBossId === null || payload.id !== this.activeBossId) return;

    const clearedSector = this.sector;
    this.activeBossId = null;

    GameStream.set('BOSS_HP', 0);
    GameStream.set('BOSS_MAX_HP', 0);
    GameStream.set('BOSS_PHASE', 0);

    this.events.emit(GameEvents.BOSS_DEFEATED, {
      sector: clearedSector,
      x: payload.x,
      y: payload.y,
    });
    this.events.emit(GameEvents.SECTOR_CLEARED, { sector: clearedSector });
    this.events.emit(GameEvents.GRANT_UPGRADE_POINTS, { amount: 2 });

    // The sector counter advances when the next sector's first breach actually begins, so the
    // victory breather still reads "SECTOR N // PURGED" everywhere (HUD, banner, telemetry).
    this.pendingSectorAdvance = true;

    this.stageActive = false;
    this.spawnQueue = [];
    this.breatherTimer = VICTORY_BREATHER_SECONDS;
    this.pendingNextStageIndex = 0;
  }

  /** Publishes the live boss's HP/phase to the HUD stream. Returns whether a boss is alive. */
  private syncActiveBoss(): boolean {
    const boss = this.findActiveBossEntity();
    if (!boss) {
      if (this.activeBossId !== null) {
        // Tracked boss vanished without a kill event (wiped): forget it, no defeat
        this.activeBossId = null;
        GameStream.set('BOSS_HP', 0);
        GameStream.set('BOSS_MAX_HP', 0);
        GameStream.set('BOSS_PHASE', 0);
      }
      return false;
    }

    const health = boss.getComponent<HealthData>(ComponentType.Health);
    if (health) {
      GameStream.set('BOSS_MAX_HP', health.max);
      GameStream.set('BOSS_HP', Math.max(0, health.current));
    }

    const aiState = boss.getComponent<AIStateData>(ComponentType.State);
    const applied = aiState?.treeState.appliedBossPhase;
    if (typeof applied === 'number' && applied > 0) {
      GameStream.set('BOSS_PHASE', applied);
    }
    return true;
  }

  private findActiveBossEntity(): Entity | null {
    const registry = this.getRegistry();
    if (!registry) return null;

    if (this.activeBossId !== null) {
      const cached = registry.getEntity(this.activeBossId);
      // Entity IDs are recycled: verify the cached id still belongs to an Overlord
      if (
        cached &&
        cached.active &&
        cached.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD
      ) {
        return cached;
      }
    }

    for (const entity of registry.getByTag(Tag.ENEMY)) {
      if (!entity.active) continue;
      const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
      if (identity?.variant === EnemyTypes.BOSS_OVERLORD) {
        this.activeBossId = entity.id as number;
        return entity;
      }
    }
    return null;
  }

  private clearExistingBoss(): void {
    const registry = this.getRegistry();
    if (registry) {
      const toDestroy: number[] = [];
      for (const entity of registry.getByTag(Tag.ENEMY)) {
        if (!entity.active) continue;
        const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
        if (identity?.variant === EnemyTypes.BOSS_OVERLORD) {
          toDestroy.push(entity.id as number);
        }
      }
      for (const id of toDestroy) {
        registry.destroyEntity(id);
      }
    }

    this.activeBossId = null;
    GameStream.set('BOSS_HP', 0);
    GameStream.set('BOSS_MAX_HP', 0);
    GameStream.set('BOSS_PHASE', 0);
  }

  /** Live hostile units (hostile bullets also carry Tag.ENEMY but never count toward the cap). */
  private getActiveEnemyCount(): number {
    const registry = this.getRegistry();
    if (!registry) return 0;
    let count = 0;
    for (const entity of registry.getByTag(Tag.ENEMY)) {
      if (entity.active && !entity.hasTag(Tag.PROJECTILE)) count++;
    }
    return count;
  }

  private applySectorSpeedScaling(delta: number): void {
    const { enemySpeedMult } = this.getSectorScaling();
    if (enemySpeedMult <= 1.001) return;

    const registry = this.getRegistry();
    if (!registry) return;

    const extraStep = (enemySpeedMult - 1.0) * Math.min(delta, 0.1);
    for (const entity of registry.getByTag(Tag.ENEMY)) {
      if (!entity.active) continue;
      if (entity.hasComponent(ComponentType.Projectile)) continue;

      const aiState = entity.getComponent<AIStateData>(ComponentType.State);
      if (aiState && (aiState.current === AI_STATE.SPAWN || aiState.stunTimer > 0)) continue;

      const transform = entity.getComponent<TransformData>(ComponentType.Transform);
      const motion = entity.getComponent<MotionData>(ComponentType.Motion);
      if (!transform || !motion) continue;

      if (Math.abs(motion.vx) + Math.abs(motion.vy) < 0.001) continue;
      transform.x += motion.vx * extraStep;
      transform.y += motion.vy * extraStep;
    }
  }

  private computeFormationPosition(
    formation: SpawnFormation,
    indexInBurst: number,
    burstTotal: number
  ): { x: number; y: number } {
    const vpW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width : 32;
    const vpH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height : 18;
    const halfW = vpW * 0.5;
    const halfH = vpH * 0.5;
    const jitter = () => (Math.random() - 0.5) * 1.4;

    switch (formation) {
      case 'boss_throne':
        return { x: BOSS_SPAWN_POS.x, y: BOSS_SPAWN_POS.y };

      case 'opposing_corners': {
        // Deal the burst round-robin over all four corners (rotated per burst); repeat visits to a
        // corner fan out along that side so the wave arrives spread instead of in one column.
        if (indexInBurst === 0) this.cornerBase = (this.cornerBase + 1) % 4;
        const corner = (this.cornerBase + indexInBurst) % 4;
        const slot = Math.floor(indexInBurst / 4);
        const sx = CORNER_SX[corner];
        const sy = CORNER_SY[corner];
        const yFrac = Math.max(0.12, 0.72 - (slot % 3) * 0.26);
        return {
          x: sx * halfW * (0.8 + (slot % 2) * 0.06) + jitter() * 0.5,
          y: sy * halfH * yFrac + jitter() * 0.6,
        };
      }

      case 'crossfire': {
        const corner = (this.formationToggle + indexInBurst) % 4;
        const sx = corner === 0 || corner === 2 ? -1 : 1;
        const sy = corner === 0 || corner === 3 ? 1 : -1;
        if (indexInBurst === burstTotal - 1) {
          this.formationToggle = (this.formationToggle + 1) % 4;
        }
        return {
          x: sx * halfW * 0.84 + jitter() * 0.3,
          y: sy * halfH * 0.68 + jitter() * 0.35,
        };
      }

      case 'pincer': {
        const side = indexInBurst % 2 === 0 ? -1 : 1;
        const spreadT = burstTotal > 1 ? indexInBurst / (burstTotal - 1) - 0.5 : 0;
        return {
          x: side * halfW * 0.82 + jitter() * 0.4,
          y: spreadT * halfH * 1.1 + jitter() * 0.5,
        };
      }

      case 'phalanx': {
        const side = indexInBurst % 2 === 0 ? -1 : 1;
        const offsetAngle = (indexInBurst / Math.max(1, burstTotal)) * Math.PI * 2;
        return {
          x: side * halfW * 0.52 + Math.cos(offsetAngle) * 1.9,
          y: halfH * 0.34 + Math.sin(offsetAngle) * 1.6,
        };
      }

      case 'flank': {
        // Alternate sides per spawn (toggle alone - adding the burst index would cancel it out)
        const side = this.formationToggle % 2 === 0 ? -1 : 1;
        this.formationToggle++;
        return {
          x: side * halfW * 0.84,
          y: (Math.random() - 0.5) * halfH * 1.2,
        };
      }

      case 'panel_raid': {
        const panels = this.panelSystem.getAllPanels();
        const livePanels = panels.filter((p) => !p.isDestroyed && p.width > 0);
        const target =
          livePanels.length > 0
            ? livePanels[(this.formationToggle + indexInBurst) % livePanels.length]
            : undefined;
        if (indexInBurst === burstTotal - 1) {
          this.formationToggle++;
        }
        if (target) {
          const edgeAngle = Math.random() * Math.PI * 2;
          return {
            x: target.x + Math.cos(edgeAngle) * (target.width * 0.5 + 0.65),
            y: target.y + Math.sin(edgeAngle) * (target.height * 0.5 + 0.65),
          };
        }
        return {
          x: (Math.random() > 0.5 ? 1 : -1) * halfW * 0.45,
          y: (Math.random() - 0.5) * halfH * 0.7,
        };
      }

      case 'surge': {
        const angle = (indexInBurst / Math.max(1, burstTotal)) * Math.PI * 2 + Math.random() * 0.2;
        return {
          x: Math.cos(angle) * halfW * 0.88,
          y: Math.sin(angle) * halfH * 0.84,
        };
      }

      case 'perimeter':
      default: {
        // Just inside the visible edge, so the arrival's warning ring (and the renderer's edge
        // chevron) is on screen for the whole telegraph
        const edge = Math.floor(Math.random() * 4);
        const inset = 1.1;
        switch (edge) {
          case 0:
            return { x: (Math.random() - 0.5) * (vpW - 2 * inset), y: halfH - inset };
          case 1:
            return { x: (Math.random() - 0.5) * (vpW - 2 * inset), y: -halfH + inset };
          case 2:
            return { x: -halfW + inset, y: (Math.random() - 0.5) * (vpH - 2 * inset) };
          default:
            return { x: halfW - inset, y: (Math.random() - 0.5) * (vpH - 2 * inset) };
        }
      }
    }
  }

  private triggerStressTest() {
    if (this.hasStressTested) return;
    this.hasStressTested = true;

    const { width, height } = ViewportHelper.viewport;
    const types = [EnemyTypes.DRILLER, EnemyTypes.HUNTER, EnemyTypes.KAMIKAZE];
    const countPerType = 100;

    types.forEach((type) => {
      for (let i = 0; i < countPerType; i++) {
        const x = (Math.random() - 0.5) * width * 1.5;
        const y = (Math.random() - 0.5) * height * 1.5;

        this.spawner.spawn(type, {
          [ComponentType.Transform]: { x, y },
          [ComponentType.State]: { current: AI_STATE.SPAWN, timers: {} },
          [ComponentType.RenderTransform]: { scale: 1.0 },
          [ComponentType.RenderEffect]: { spawnProgress: 0.0, spawnVelocity: 0.0 },
        });
      }
    });
  }

  private runScenario(panels: ReturnType<IPanelSystem['getAllPanels']>) {
    for (const panelConfig of scenario.panels as Array<{
      id: string;
      damage?: number;
      damageMin?: number;
      damageMax?: number;
      enemies?: number;
      enemiesMin?: number;
      enemiesMax?: number;
    }>) {
      const targetPanel = panels.find((p) => p.id === panelConfig.id);
      if (!targetPanel) continue;

      let dmg = panelConfig.damage || 0;
      if (panelConfig.damageMin !== undefined && panelConfig.damageMax !== undefined) {
        dmg =
          panelConfig.damageMin +
          Math.floor(Math.random() * (panelConfig.damageMax - panelConfig.damageMin));
      }
      if (dmg > 0) {
        this.panelSystem.damagePanel(targetPanel.id, dmg, { silent: true });
      }

      let enemyCount = panelConfig.enemies || 0;
      if (panelConfig.enemiesMin !== undefined && panelConfig.enemiesMax !== undefined) {
        enemyCount =
          panelConfig.enemiesMin +
          Math.floor(Math.random() * (panelConfig.enemiesMax - panelConfig.enemiesMin + 1));
      }
      if (enemyCount > 0) {
        this.spawnDrillerOn(targetPanel, enemyCount);
      }
    }
  }

  private spawnDrillerOn(panel: ReturnType<IPanelSystem['getAllPanels']>[number], count: number) {
    const offset = ENEMIES[EnemyTypes.DRILLER]?.params?.spawnOffset || 0.32;
    // Latch points must sit inside the arena safe area (a panel's top edge can hide under the header)
    getArenaSafeRect(0.85 * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN, SAFE_RECT);

    for (let i = 0; i < count; i++) {
      const first = Math.floor(Math.random() * 4);
      const u = Math.random() - 0.5;
      let edgeX = 0;
      let edgeY = 0;
      let normalX = 0;
      let normalY = 0;

      const halfW = panel.width / 2;
      const halfH = panel.height / 2;

      for (let attempt = 0; attempt < 4; attempt++) {
        const side = (first + attempt) % 4;
        switch (side) {
          case 0:
            edgeX = u * panel.width;
            edgeY = halfH;
            normalX = 0;
            normalY = 1;
            break;
          case 1:
            edgeX = u * panel.width;
            edgeY = -halfH;
            normalX = 0;
            normalY = -1;
            break;
          case 2:
            edgeX = -halfW;
            edgeY = u * panel.height;
            normalX = -1;
            normalY = 0;
            break;
          default:
            edgeX = halfW;
            edgeY = u * panel.height;
            normalX = 1;
            normalY = 0;
            break;
        }
        const ox = panel.x + edgeX + normalX * offset;
        const oy = panel.y + edgeY + normalY * offset;
        if (ox >= SAFE_RECT.left && ox <= SAFE_RECT.right && oy >= SAFE_RECT.bottom && oy <= SAFE_RECT.top) break;
      }

      const spawnX = panel.x + edgeX + normalX * offset;
      const spawnY = panel.y + edgeY + normalY * offset;
      const angle = Math.atan2(-normalY, -normalX);

      // Telegraphed like every other arrival; materializes already latched onto the panel edge
      // (crowded edges fan out ALONG the edge first)
      const pending = this.queueTelegraphedSpawn(
        EnemyTypes.DRILLER, spawnX, spawnY, SPAWN_TELEGRAPH_SECONDS, SPAWN_WARNING_COLOR, false,
        Math.abs(normalY), Math.abs(normalX)
      );
      if (pending) pending.panelDrillerRotation = angle;
    }
  }

  private materializePanelDriller(x: number, y: number, rotation: number): Entity {
    return this.spawner.spawn(EnemyTypes.DRILLER, {
      [ComponentType.Transform]: { x, y, scale: 1.0, rotation },
      [ComponentType.State]: {
        current: 'ACTIVE',
        timers: { spawn: 0, drillAudio: Math.random() * 0.2 },
      },
      [ComponentType.RenderTransform]: { scale: 1.0 },
    });
  }

  private handleBreaches(delta: number) {
    if (this.peaceMode) return;

    const allPanels = this.panelSystem.getAllPanels();
    const deadPanels = allPanels.filter((p) => p.isDestroyed && p.width > 0);
    if (deadPanels.length === 0) return;

    const activeAndPending = this.getActiveEnemyCount() + this.countPendingNonBossTelegraphs();
    if (activeAndPending >= MAX_ACTIVE_ENEMIES) return;

    const enemiesPerSecondPerPanel = Math.min(0.7, 0.2 + this.totalElapsed * 0.004);
    const spawnChance = enemiesPerSecondPerPanel * delta;

    for (const p of deadPanels) {
      if (Math.random() < spawnChance) {
        this.spawnBreachEnemy(p);
        break;
      }
    }
  }

  private spawnBreachEnemy(p: ReturnType<IPanelSystem['getAllPanels']>[number]) {
    const rand = Math.random();
    let type: ArchetypeID = EnemyTypes.DRILLER;
    if (rand > 0.85) type = EnemyTypes.HUNTER;
    else if (rand > 0.6) type = EnemyTypes.KAMIKAZE;

    const safeW = p.width * 0.7;
    const safeH = p.height * 0.7;

    const offsetX = (Math.random() - 0.5) * safeW;
    const offsetY = (Math.random() - 0.5) * safeH;

    this.queueTelegraphedSpawn(
      type,
      p.x + offsetX,
      p.y + offsetY,
      SPAWN_TELEGRAPH_SECONDS,
      SPAWN_WARNING_COLOR,
      false
    );
  }

  teardown(): void {
    this.reset();
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
