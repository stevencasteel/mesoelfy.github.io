import { IGameSystem, IEntitySpawner, IPanelSystem, IGameEventService, IEntityRegistry } from '@/engine/interfaces';
import { EnemyTypes, ArchetypeID } from '@/engine/config/Identifiers';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { GameEvents, GameEventPayloads } from '@/engine/signals/GameEvents';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { GameStream } from '@/engine/state/GameStream';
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
  getScenarioByIndex,
  getScenarioById,
  getSectorScaling,
} from '@/engine/config/Scenarios';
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

/** Escort / add warning colour (stage-agnostic warning yellow-white). */
const ESCORT_WARNING_COLOR = '#FFE45C';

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
          this.queueTelegraphedSpawn(EnemyTypes.BOSS_OVERLORD, bx, by, BOSS_TELEGRAPH_SECONDS, '#FFD700', true);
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
      '#FFD700',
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
    useGameStore.getState().repairAllPanels();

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

  private queueScenarioEvent(event: ScenarioSpawnEvent, stageAccent: string): void {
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
        accentColor: isBoss ? '#FFD700' : stageAccent,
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
      opts?.color ?? ESCORT_WARNING_COLOR,
      false
    );
    return true;
  }

  /** Pending (telegraphed, not yet materialized) arrivals, for QA / tests. */
  public getPendingSpawnCount(): number {
    return this.telegraphedSpawns.length;
  }

  private queueTelegraphedSpawn(
    type: ArchetypeID,
    x: number,
    y: number,
    duration: number,
    color: string,
    isBoss: boolean
  ): void {
    if (isBoss) {
      // Exactly one boss: never telegraph a second one while one is alive or already incoming
      if (this.findActiveBossEntity()) return;
      for (let i = 0; i < this.telegraphedSpawns.length; i++) {
        if (this.telegraphedSpawns[i].isBoss) return;
      }
      this.events.emit(GameEvents.PLAY_SOUND, { key: 'loop_warning', x });
      this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.35 });
    }

    const radius = isBoss ? 2.4 : 0.85;
    this.telegraphedSpawns.push({
      type,
      x,
      y,
      elapsed: 0,
      duration: Math.max(MIN_SPAWN_TELEGRAPH_SECONDS, duration),
      radius,
      color,
      isBoss,
      ring: { x, y, radius, progress: 0, color, opacity: isBoss ? 0.92 : 0.82 },
      innerRing: isBoss ? { x, y, radius: radius * 0.58, progress: 0, color: '#FF003C', opacity: 0.8 } : null,
      panelDrillerRotation: null,
    });
  }

  private updateTelegraphedSpawns(delta: number): void {
    let activeCount = this.getActiveEnemyCount();
    // The boss materializes after the sweep: materializeBoss() rebuilds telegraphedSpawns
    let dueBoss: PendingTelegraphedSpawn | null = null;

    // `elapsed` = time the warning ring has actually been on screen: it is pushed first and only
    // then advanced, so an arrival materializes after >= `duration` of visible warning.
    for (let i = this.telegraphedSpawns.length - 1; i >= 0; i--) {
      const pending = this.telegraphedSpawns[i];

      if (pending.elapsed >= pending.duration - 1e-6) {
        if (!pending.isBoss && activeCount >= MAX_ACTIVE_ENEMIES) {
          pending.elapsed = Math.max(0, pending.duration - CAP_DEFER_SECONDS);
        } else {
          if (pending.isBoss) dueBoss = pending;
          else if (pending.panelDrillerRotation !== null) {
            this.materializePanelDriller(pending.x, pending.y, pending.panelDrillerRotation);
            activeCount++;
          } else {
            this.materializeEnemy(pending.type, pending.x, pending.y);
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

    for (let i = 0; i < count; i++) {
      const side = Math.floor(Math.random() * 4);
      let edgeX = 0;
      let edgeY = 0;
      let normalX = 0;
      let normalY = 0;

      const halfW = panel.width / 2;
      const halfH = panel.height / 2;

      switch (side) {
        case 0:
          edgeX = (Math.random() - 0.5) * panel.width;
          edgeY = halfH;
          normalX = 0;
          normalY = 1;
          break;
        case 1:
          edgeX = (Math.random() - 0.5) * panel.width;
          edgeY = -halfH;
          normalX = 0;
          normalY = -1;
          break;
        case 2:
          edgeX = -halfW;
          edgeY = (Math.random() - 0.5) * panel.height;
          normalX = -1;
          normalY = 0;
          break;
        case 3:
          edgeX = halfW;
          edgeY = (Math.random() - 0.5) * panel.height;
          normalX = 1;
          normalY = 0;
          break;
      }

      const spawnX = panel.x + edgeX + normalX * offset;
      const spawnY = panel.y + edgeY + normalY * offset;
      const angle = Math.atan2(-normalY, -normalX);

      // Telegraphed like every other arrival; materializes already latched onto the panel edge
      this.queueTelegraphedSpawn(EnemyTypes.DRILLER, spawnX, spawnY, SPAWN_TELEGRAPH_SECONDS, '#FF003C', false);
      this.telegraphedSpawns[this.telegraphedSpawns.length - 1].panelDrillerRotation = angle;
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
      '#FF003C',
      false
    );
  }

  teardown(): void {
    this.reset();
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
