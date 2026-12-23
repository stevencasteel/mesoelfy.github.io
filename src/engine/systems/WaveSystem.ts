import { PANEL_KEYS } from '@/engine/state/panelKeys';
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
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { useGameStore } from '@/engine/state/game/useGameStore';
import type { HealthSystem } from '@/engine/systems/HealthSystem';
import type { PanelBuffSystem } from '@/engine/systems/PanelBuffSystem';
import {
  SECTOR_SCENARIOS,
  ScenarioId,
  ScenarioSpawnEvent,
  ScenarioStage,
  SpawnFormation,
  MAX_ACTIVE_ENEMIES,
  SPAWN_TELEGRAPH_SECONDS,
  MIN_SPAWN_TELEGRAPH_SECONDS,
  BOSS_TELEGRAPH_SECONDS,
  CAP_DEFER_SECONDS,
  BOSS_SPAWN_POS,
  SPAWN_WARNING_COLOR,
  getScenarioByIndex,
  getScenarioById,
} from '@/engine/config/Scenarios';
import { ArenaSafeRect, getArenaSafeRect } from '@/engine/config/ArenaSafeArea';
import { PanelId } from '@/engine/config/PanelConfig';

interface QueuedSpawn {
  type: ArchetypeID;
  time: number;
  formation: SpawnFormation;
  telegraphDuration: number;
  /** Place in the group, so a formation can lay itself out. */
  slot: number;
  count: number;
  /** Flanks alternate which side opens. */
  mirrored: boolean;
}

interface PendingSpawn {
  type: ArchetypeID;
  x: number;
  y: number;
  elapsed: number;
  duration: number;
  isBoss: boolean;
  ring: RingTelegraph;
  /** Boss only: a fast inner counter-ring. */
  innerRing: RingTelegraph | null;
}

export interface TelegraphedSpawnRequest {
  duration?: number;
  color?: string;
}

/**
 * intro    banner on screen, nothing spawning yet (wave 1: waits for the tutorial repair)
 * active   spawning and fighting
 * clearing everything is dead; a short beat before the reward
 * waiting  the upgrade draft is open
 * won      the Overlord is down
 */
export type DirectorState = 'idle' | 'intro' | 'active' | 'clearing' | 'waiting' | 'won';

export interface CurrentScenarioInfo {
  stageIndex: number;
  id: ScenarioId;
  label: string;
  accentColor: string;
  stageTimer: number;
  isBossStage: boolean;
  activeBossId: number | null;
  state: DirectorState;
}

export const SPAWN_RING_SPACING = 2.4;
export const SPAWN_RING_DRAW_SCALE = 1.18;
const SPAWN_SAFE_MARGIN = 0.2;
const SPAWN_RING_RADIUS = 0.85;
/** A rift never opens closer than this to the ship. */
const RIFT_PLAYER_CLEARANCE = 4.5;
const PLACEMENT_TRIES = 24;
/** Planned formation slots may sit this much closer together than free spawns. */
const SLOT_OVERLAP = 0.8;

const INTRO_SECONDS = 2.2;
/** Wave 1 holds the first spawn until the player has rebooted the downed window (or gives up). */
const TUTORIAL_MAX_SECONDS = 8;
const TUTORIAL_PANEL = PanelId.ART;
const CLEAR_BEAT_SECONDS = 1.3;
/** An empty arena never waits longer than this for the next group's warning rings. */
const LULL_SECONDS = 0.7;
const VICTORY_BEAT_SECONDS = 2.6;
/** Safety net: stragglers that never reach the player are swept away this long after the last spawn. */
const STRAGGLER_SWEEP_SECONDS = 40;

const ARRIVAL_RIPPLE_RADIUS = 6.0;
const ARRIVAL_RIPPLE_INTENSITY = 0.25;

const BOSS_PHASE_HP_RATIO: Record<1 | 2 | 3, number> = { 1: 1.0, 2: 0.65, 3: 0.3 };
const DEFAULT_BOSS_BASE_HP = 360;
export const BOSS_DISPLAY_NAME = 'OVERLORD_CORE';
export const SECTOR_CLIMAX_LABEL = '[SYS] WINDOWS AND HULL RESTORED';

const VALID_ENEMY_TYPES = new Set<string>(Object.values(EnemyTypes));
const ALL_PANEL_IDS: readonly PanelId[] = [PanelId.IDENTITY, PanelId.SOCIAL, PanelId.FEED, PanelId.ART, PanelId.VIDEO];
const SAFE_RECT: ArenaSafeRect = { left: 0, right: 0, top: 0, bottom: 0 };
const ARRIVAL_SHOCK = { x: 0, y: 0, radius: ARRIVAL_RIPPLE_RADIUS, color: '#FFFFFF', intensity: ARRIVAL_RIPPLE_INTENSITY };

/** Arrivals are announced in the colour of what is arriving. */
const spawnColor = (type: ArchetypeID): string => ENEMIES[type as keyof typeof ENEMIES]?.visual.color ?? SPAWN_WARNING_COLOR;

export const listOfflinePanels = (): PanelId[] =>
  ALL_PANEL_IDS.filter((id) => GameStream.get(PANEL_KEYS[id].dead) > 0);

export class WaveSystem implements IGameSystem {
  private state: DirectorState = 'idle';
  private stateTimer = 0;
  private stageIndex = 0;
  private stageTimer = 0;
  private stageEventCursor = 0;
  private sinceLastSpawn = 0;
  private activeBossId: number | null = null;
  private flankMirrored = false;
  private tutorial = false;

  private spawnQueue: QueuedSpawn[] = [];
  private pending: PendingSpawn[] = [];
  private unsubs: (() => void)[] = [];
  private peaceMode = false;
  private placed = { x: 0, y: 0 };

  constructor(
    private spawner: IEntitySpawner,
    private panelSystem: IPanelSystem,
    private events: IGameEventService
  ) {
    this.unsubs.push(
      this.events.subscribe(GameEvents.ENEMY_DESTROYED, (p) => this.handleEnemyDestroyed(p))
    );
    this.unsubs.push(
      this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
        this.peaceMode = p.debugFlags.peaceMode;
      })
    );
  }

  // --- Run control (driven by RunSystem) ------------------------------------

  /** Starts a fresh campaign at wave 1. The caller has already wiped the arena. */
  public startRun(): void {
    this.stop();
    this.startStage(0);
  }

  /** Advances after the upgrade draft. */
  public nextWave(): void {
    if (this.state !== 'waiting') return;
    this.startStage(this.stageIndex + 1);
  }

  public stop(): void {
    this.state = 'idle';
    this.stateTimer = 0;
    this.stageIndex = 0;
    this.stageTimer = 0;
    this.stageEventCursor = 0;
    this.sinceLastSpawn = 0;
    this.activeBossId = null;
    this.flankMirrored = false;
    this.tutorial = false;
    this.spawnQueue = [];
    this.pending = [];
    TelegraphBuffer.clearRings();
    GameStream.set('SCENARIO_INDEX', 0);
    this.publishBoss(0, 0, 0);
  }

  public getState(): DirectorState {
    return this.state;
  }

  public getCurrentScenarioInfo(): CurrentScenarioInfo {
    const stage = this.getStage();
    return {
      stageIndex: stage.index,
      id: stage.id,
      label: stage.label,
      accentColor: stage.accentColor,
      stageTimer: this.stageTimer,
      isBossStage: stage.isBossStage,
      activeBossId: this.activeBossId,
      state: this.state,
    };
  }

  // --- QA / debug ------------------------------------------------------------

  /** Jumps straight into a wave. `immediate` also skips the intro banner and materializes a boss. */
  public jumpToScenario(scenarioId: string, immediate = false): CurrentScenarioInfo | null {
    const target = getScenarioById(scenarioId);
    if (!target) {
      console.warn(`[WaveSystem] Unknown scenario ID: ${scenarioId}`);
      return null;
    }
    this.clearArena();
    this.startStage(target.index);
    this.tutorial = false;
    if (immediate) {
      this.beginActive();
      if (target.isBossStage) {
        this.stageEventCursor = target.events.length;
        this.snapBossActive(this.materializeBoss(BOSS_SPAWN_POS.x, BOSS_SPAWN_POS.y));
      } else {
        this.queueDueEvents();
        this.processSpawnQueue();
      }
    }
    return this.getCurrentScenarioInfo();
  }

  public spawnWaveTest(type: string, count: number, x?: number, y?: number): number[] {
    const normalized = type.toLowerCase();
    const resolved = (VALID_ENEMY_TYPES.has(normalized) ? normalized : type) as ArchetypeID;
    const safeCount = Math.max(1, Math.min(Math.floor(count || 1), MAX_ACTIVE_ENEMIES));
    const ids: number[] = [];
    for (let i = 0; i < safeCount; i++) {
      let sx: number;
      let sy: number;
      if (x !== undefined && y !== undefined) {
        const spread = safeCount === 1 ? 0 : Math.min(2.2, 0.7 + safeCount * 0.12);
        const angle = (i / safeCount) * Math.PI * 2;
        sx = x + Math.cos(angle) * spread;
        sy = y + Math.sin(angle) * spread;
      } else if (resolved === EnemyTypes.BOSS_OVERLORD) {
        sx = BOSS_SPAWN_POS.x;
        sy = BOSS_SPAWN_POS.y;
      } else {
        this.pickPosition({ formation: 'rift', slot: 0, count: 1, mirrored: false });
        sx = this.placed.x;
        sy = this.placed.y;
      }
      const entity = this.materializeEnemy(resolved, sx, sy);
      if (resolved === EnemyTypes.BOSS_OVERLORD) this.snapBossActive(entity);
      ids.push(entity.id as number);
    }
    return ids;
  }

  public setBossPhase(phase: 1 | 2 | 3): void {
    const clamped = Math.max(1, Math.min(3, Math.round(phase))) as 1 | 2 | 3;
    let boss = this.findActiveBossEntity();
    if (!boss) {
      this.jumpToScenario('BOSS_OVERLORD', true);
      boss = this.findActiveBossEntity();
      if (!boss) return;
    }
    this.snapBossActive(boss);
    const ai = boss.getComponent<AIStateData>(ComponentType.State);
    if (ai) {
      ai.data.bossPhase = clamped;
      ai.treeState.invulnFloorHp = 0;
    }
    const health = boss.getComponent<HealthData>(ComponentType.Health);
    if (health && health.max > 0) {
      health.current = Math.max(1, Math.round(health.max * BOSS_PHASE_HP_RATIO[clamped]));
      health.invincibilityTime = 0;
      GameStream.set('BOSS_MAX_HP', health.max);
      GameStream.set('BOSS_HP', health.current);
    }
  }

  /** Drops queued and pending spawns and removes the boss without counting a kill. */
  public clearArena(): void {
    this.spawnQueue = [];
    this.pending = [];
    TelegraphBuffer.clearRings();
    this.clearExistingBoss();
  }

  /** QA: everything this wave still had to send is cancelled (the caller removes what is live). */
  public skipSpawns(): void {
    if (this.state === 'intro') this.beginActive();
    this.stageEventCursor = this.getStage().events.length;
    this.spawnQueue = [];
    this.pending = [];
    TelegraphBuffer.clearRings();
  }

  public isBossAlive(): boolean {
    return this.findActiveBossEntity() !== null;
  }

  public getPendingSpawnCount(): number {
    return this.pending.length;
  }

  // --- Frame -------------------------------------------------------------------

  update(delta: number, _time: number): void {
    TelegraphBuffer.clearRings();
    if (this.state === 'idle') return;
    if (this.panelSystem.systemIntegrity <= 0) return;

    this.syncActiveBoss();
    this.updatePendingSpawns(delta);
    if (this.peaceMode) return;

    this.stateTimer += delta;
    switch (this.state) {
      case 'intro': {
        const repaired = !this.tutorial || GameStream.get('PANEL_DEAD_ART') === 0;
        const ready = this.tutorial
          ? (repaired && this.stateTimer >= INTRO_SECONDS) || this.stateTimer >= TUTORIAL_MAX_SECONDS
          : this.stateTimer >= INTRO_SECONDS;
        if (ready) this.beginActive();
        break;
      }
      case 'active': {
        this.stageTimer += delta;
        this.skipDeadAir();
        this.queueDueEvents();
        this.processSpawnQueue();
        const stage = this.getStage();
        const allSent =
          this.stageEventCursor >= stage.events.length && this.spawnQueue.length === 0 && this.pending.length === 0;
        if (!allSent || stage.isBossStage) {
          this.sinceLastSpawn = 0;
          break;
        }
        this.sinceLastSpawn += delta;
        if (this.sinceLastSpawn > STRAGGLER_SWEEP_SECONDS) this.sweepStragglers();
        if (this.countHostiles() === 0) this.enter('clearing');
        break;
      }
      case 'clearing':
        if (this.stateTimer >= CLEAR_BEAT_SECONDS) {
          this.enter('waiting');
          this.events.emit(GameEvents.WAVE_CLEARED, { wave: this.stageIndex + 1, total: SECTOR_SCENARIOS.length });
        }
        break;
      case 'won':
        if (this.stateTimer >= VICTORY_BEAT_SECONDS) {
          this.enter('idle');
          this.events.emit(GameEvents.RUN_WON, null);
        }
        break;
      default:
        break;
    }
  }

  // --- Internals -----------------------------------------------------------------

  private enter(state: DirectorState): void {
    this.state = state;
    this.stateTimer = 0;
  }

  private getStage(): ScenarioStage {
    return getScenarioByIndex(this.stageIndex);
  }

  private startStage(index: number): void {
    const stage = getScenarioByIndex(index);
    this.stageIndex = stage.index;
    this.stageTimer = 0;
    this.stageEventCursor = 0;
    this.sinceLastSpawn = 0;
    this.spawnQueue = [];
    this.pending = [];
    this.enter('intro');
    GameStream.set('SCENARIO_INDEX', stage.index);

    this.tutorial = stage.index === 0;
    if (this.tutorial) useGameStore.getState().damagePanel(TUTORIAL_PANEL, 9999, { silent: true });
    if (stage.isBossStage) this.restoreForClimax();

    this.events.emit(GameEvents.SCENARIO_CHANGED, {
      id: stage.id,
      index: stage.index,
      total: SECTOR_SCENARIOS.length,
      label: stage.label,
      tip: stage.tip,
      accentColor: stage.accentColor,
    });
  }

  private beginActive(): void {
    this.tutorial = false;
    this.enter('active');
  }

  /** The boss fight always starts from a full hull and five intact windows. */
  private restoreForClimax(): void {
    const health = this.trySystem<HealthSystem>('HealthSystem');
    if (health) {
      health.restoreHull();
      GameStream.set('PLAYER_HEALTH', health.playerHealth);
    }
    this.trySystem<PanelBuffSystem>('PanelBuffSystem')?.purgeAllHijacks();
    const restored = listOfflinePanels();
    useGameStore.getState().repairAllPanels();
    this.events.emit(GameEvents.PANELS_RESET, { reason: 'SECTOR_CLIMAX', restored });
    this.events.emit(GameEvents.SECTOR_CLIMAX, { sector: 1, label: SECTOR_CLIMAX_LABEL });
  }

  private trySystem<T extends IGameSystem>(id: string): T | null {
    try {
      return ServiceLocator.getSystem<T>(id);
    } catch {
      return null;
    }
  }

  /** Clearing a group early brings the next one forward: good play is answered, not made to wait. */
  private skipDeadAir(): void {
    const next = this.getStage().events[this.stageEventCursor];
    if (!next || next.at - this.stageTimer <= LULL_SECONDS) return;
    if (this.spawnQueue.length > 0 || this.pending.length > 0 || this.countHostiles() > 0) return;
    this.stageTimer = next.at - LULL_SECONDS;
  }

  private queueDueEvents(): void {
    const events = this.getStage().events;
    while (this.stageEventCursor < events.length && events[this.stageEventCursor].at <= this.stageTimer) {
      this.queueEvent(events[this.stageEventCursor]);
      this.stageEventCursor++;
    }
  }

  private queueEvent(event: ScenarioSpawnEvent): void {
    const telegraphDuration = event.type === EnemyTypes.BOSS_OVERLORD ? BOSS_TELEGRAPH_SECONDS : SPAWN_TELEGRAPH_SECONDS;
    if (event.formation === 'flank') this.flankMirrored = !this.flankMirrored;
    for (let i = 0; i < event.count; i++) {
      this.spawnQueue.push({
        type: event.type,
        time: this.stageTimer + i * event.interval,
        formation: event.formation,
        telegraphDuration,
        slot: i,
        count: event.count,
        mirrored: this.flankMirrored,
      });
    }
  }

  private processSpawnQueue(): void {
    const active = this.countHostiles();
    let w = 0;
    for (let i = 0; i < this.spawnQueue.length; i++) {
      const item = this.spawnQueue[i];
      if (this.stageTimer >= item.time) {
        const isBoss = item.type === EnemyTypes.BOSS_OVERLORD;
        if (!isBoss && active + this.pending.length >= MAX_ACTIVE_ENEMIES) {
          item.time = this.stageTimer + CAP_DEFER_SECONDS;
        } else {
          if (isBoss) {
            this.placed.x = BOSS_SPAWN_POS.x;
            this.placed.y = BOSS_SPAWN_POS.y;
          } else {
            this.pickPosition(item);
          }
          this.addPending(item.type, this.placed.x, this.placed.y, item.telegraphDuration, spawnColor(item.type));
          continue;
        }
      }
      this.spawnQueue[w++] = item;
    }
    this.spawnQueue.length = w;
  }

  /** Telegraphed spawn requested by an enemy AI (the Overlord's escorts). */
  public requestTelegraphedSpawn(type: ArchetypeID, x: number, y: number, opts?: TelegraphedSpawnRequest): boolean {
    if (type === EnemyTypes.BOSS_OVERLORD || this.state === 'idle') return false;
    getArenaSafeRect(SPAWN_RING_RADIUS * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN, SAFE_RECT);
    this.addPending(
      type,
      Math.max(SAFE_RECT.left, Math.min(SAFE_RECT.right, x)),
      Math.max(SAFE_RECT.bottom, Math.min(SAFE_RECT.top, y)),
      opts?.duration ?? SPAWN_TELEGRAPH_SECONDS,
      opts?.color ?? SPAWN_WARNING_COLOR
    );
    return true;
  }

  private addPending(type: ArchetypeID, x: number, y: number, duration: number, color: string): void {
    const isBoss = type === EnemyTypes.BOSS_OVERLORD;
    if (isBoss) {
      if (this.findActiveBossEntity() || this.pending.some((p) => p.isBoss)) return;
      this.events.emit(GameEvents.PLAY_SOUND, { key: 'loop_warning', x });
      this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.35 });
    }
    const radius = isBoss ? 2.4 : SPAWN_RING_RADIUS;
    this.pending.push({
      type,
      x,
      y,
      elapsed: 0,
      duration: Math.max(MIN_SPAWN_TELEGRAPH_SECONDS, duration),
      isBoss,
      ring: { x, y, radius, progress: 0, color, opacity: isBoss ? 0.92 : 0.75 },
      innerRing: isBoss ? { x, y, radius: radius * 0.58, progress: 0, color, opacity: 0.8 } : null,
    });
  }

  /**
   * The open arena is whatever the windows leave free: between the side columns, under the header
   * and above the bottom window. Writes SAFE_RECT.
   */
  private measureArena(inset: number): void {
    getArenaSafeRect(inset, SAFE_RECT);
    const width = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width : 40;
    let { left, right, bottom } = SAFE_RECT;
    for (const panel of this.panelSystem.getAllPanels()) {
      if (panel.width <= 0) continue;
      if (panel.x < -width * 0.18) left = Math.max(left, panel.right + inset);
      else if (panel.x > width * 0.18) right = Math.min(right, panel.left - inset);
      else bottom = Math.max(bottom, panel.top + inset);
    }
    if (right - left > 2) {
      SAFE_RECT.left = left;
      SAFE_RECT.right = right;
    }
    if (SAFE_RECT.top - bottom > 2) SAFE_RECT.bottom = bottom;
  }

  /**
   * Chooses a spawn point inside the open arena. Lines are drawn as lines: 'top' sweeps across in
   * even steps, 'flank' climbs down both edges in pairs. A slot too close to the ship (or to another
   * warning) falls back to a clear spot along the same edge. Writes this.placed.
   */
  private pickPosition({ formation, slot, count, mirrored }: Pick<QueuedSpawn, 'formation' | 'slot' | 'count' | 'mirrored'>): void {
    this.measureArena(SPAWN_RING_RADIUS * SPAWN_RING_DRAW_SCALE + SPAWN_SAFE_MARGIN);
    const { left, right, top, bottom } = SAFE_RECT;
    const w = right - left;
    const h = top - bottom;
    const player = this.findPlayerTransform();
    const side = (slot % 2 === 0) === mirrored ? right : left;
    const planned = formation === 'top' || formation === 'flank';

    let bestX = (left + right) / 2;
    let bestY = top;
    let bestClear = -Infinity;
    for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
      let x: number;
      let y: number;
      const onSlot = planned && attempt === 0;
      if (onSlot && formation === 'top') {
        x = left + (w * (slot + 0.5)) / count;
        y = top;
      } else if (onSlot) {
        x = side;
        y = top - h * (0.08 + (0.75 * (Math.floor(slot / 2) + 0.5)) / Math.ceil(count / 2));
      } else if (formation === 'top') {
        x = left + Math.random() * w;
        y = top - Math.random() * Math.min(1.2, h * 0.15);
      } else if (formation === 'flank') {
        x = side;
        y = bottom + h * (0.15 + Math.random() * 0.8);
      } else {
        x = left + w * (0.08 + Math.random() * 0.84);
        y = bottom + h * (0.15 + Math.random() * 0.8);
      }
      let clear = Infinity;
      for (const p of this.pending) clear = Math.min(clear, Math.hypot(p.x - x, p.y - y) - SPAWN_RING_SPACING * (onSlot ? SLOT_OVERLAP : 1));
      if (player) clear = Math.min(clear, Math.hypot(player.x - x, player.y - y) - RIFT_PLAYER_CLEARANCE);
      if (clear > bestClear) {
        bestClear = clear;
        bestX = x;
        bestY = y;
      }
      if (clear >= 0) break;
    }
    this.placed.x = bestX;
    this.placed.y = bestY;
  }

  private findPlayerTransform(): TransformData | null {
    const registry = this.getRegistry();
    if (!registry) return null;
    for (const p of registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      if (p.getComponent<IdentityData>(ComponentType.Identity)?.variant !== 'PLAYER') continue;
      return p.getComponent<TransformData>(ComponentType.Transform) ?? null;
    }
    return null;
  }

  private updatePendingSpawns(delta: number): void {
    let bossDue: PendingSpawn | null = null;
    // The ring is pushed before the clock advances: an arrival always shows its full warning.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (p.elapsed >= p.duration - 1e-6) {
        if (p.isBoss) bossDue = p;
        else {
          const spawned = this.materializeEnemy(p.type, p.x, p.y);
          this.events.emit(GameEvents.ENEMY_SPAWNED, { type: p.type, id: spawned.id as number });
          this.emitArrivalRipple(p.type, p.x, p.y);
          this.pending.splice(i, 1);
        }
        continue;
      }
      const progress = Math.max(0, Math.min(1, p.elapsed / p.duration));
      p.ring.progress = progress;
      TelegraphBuffer.pushRing(p.ring);
      if (p.innerRing) {
        p.innerRing.progress = (progress * 2) % 1;
        TelegraphBuffer.pushRing(p.innerRing);
      }
      p.elapsed += delta;
    }
    if (bossDue) this.materializeBoss(bossDue.x, bossDue.y);
  }

  private emitArrivalRipple(type: ArchetypeID, x: number, y: number): void {
    ARRIVAL_SHOCK.x = x;
    ARRIVAL_SHOCK.y = y;
    ARRIVAL_SHOCK.color = spawnColor(type);
    this.events.emit(GameEvents.SHOCKWAVE, ARRIVAL_SHOCK);
  }

  private materializeEnemy(type: ArchetypeID, x: number, y: number): Entity {
    if (type === EnemyTypes.BOSS_OVERLORD) return this.materializeBoss(x, y);
    return this.spawner.spawnEnemy(type, x, y);
  }

  /** The only way a boss enters the world; returns the live one if there is already one. */
  private materializeBoss(x: number, y: number): Entity {
    const existing = this.findActiveBossEntity();
    if (existing) return existing;
    this.pending = this.pending.filter((p) => !p.isBoss);
    this.spawnQueue = this.spawnQueue.filter((s) => s.type !== EnemyTypes.BOSS_OVERLORD);

    const entity = this.spawner.spawnEnemy(EnemyTypes.BOSS_OVERLORD, x, y);
    const health = entity.getComponent<HealthData>(ComponentType.Health);
    const maxHp = health ? health.max : DEFAULT_BOSS_BASE_HP;
    this.activeBossId = entity.id as number;

    const ai = entity.getComponent<AIStateData>(ComponentType.State);
    if (ai) {
      ai.data.bossPhase = 1;
      ai.treeState.appliedBossPhase = -1; // BossOverlordLogic announces PHASE I on its first tick
    }
    this.publishBoss(health?.current ?? maxHp, maxHp, 1);
    this.events.emit(GameEvents.BOSS_SPAWNED, { id: entity.id as number, maxHp, sector: 1, name: BOSS_DISPLAY_NAME });
    this.events.emit(GameEvents.PLAY_SOUND, { key: 'fx_boss_phase', x });
    return entity;
  }

  private snapBossActive(boss: Entity): void {
    const ai = boss.getComponent<AIStateData>(ComponentType.State);
    if (ai) ai.current = AI_STATE.ACTIVE;
    const effect = boss.getComponent<RenderEffect>(ComponentType.RenderEffect);
    if (effect) {
      effect.spawnProgress = 1.0;
      effect.spawnVelocity = 0;
    }
  }

  private handleEnemyDestroyed(payload: GameEventPayloads[GameEvents.ENEMY_DESTROYED]): void {
    // Only a real kill of the tracked boss counts (wipes go through clearExistingBoss)
    if (payload.type !== EnemyTypes.BOSS_OVERLORD) return;
    if (this.activeBossId === null || payload.id !== this.activeBossId) return;
    this.activeBossId = null;
    this.publishBoss(0, 0, 0);
    this.events.emit(GameEvents.BOSS_DEFEATED, { sector: 1, x: payload.x, y: payload.y });
    this.spawnQueue = [];
    this.pending = [];
    this.sweepStragglers();
    this.enter('won');
  }

  private publishBoss(hp: number, maxHp: number, phase: number): void {
    GameStream.set('BOSS_HP', hp);
    GameStream.set('BOSS_MAX_HP', maxHp);
    GameStream.set('BOSS_PHASE', phase);
  }

  private syncActiveBoss(): void {
    const boss = this.findActiveBossEntity();
    if (!boss) {
      if (this.activeBossId !== null) {
        this.activeBossId = null;
        this.publishBoss(0, 0, 0);
      }
      return;
    }
    const health = boss.getComponent<HealthData>(ComponentType.Health);
    if (health) {
      GameStream.set('BOSS_MAX_HP', health.max);
      GameStream.set('BOSS_HP', Math.max(0, health.current));
    }
    const ai = boss.getComponent<AIStateData>(ComponentType.State);
    if (ai?.data.bossPhase && ai.data.bossPhase > 0) GameStream.set('BOSS_PHASE', ai.data.bossPhase);
  }

  private getRegistry(): IEntityRegistry | null {
    try {
      return ServiceLocator.getRegistry();
    } catch {
      return null;
    }
  }

  private findActiveBossEntity(): Entity | null {
    const registry = this.getRegistry();
    if (!registry) return null;
    if (this.activeBossId !== null) {
      const cached = registry.getEntity(this.activeBossId);
      if (cached && cached.active) return cached;
    }
    for (const entity of registry.getByTag(Tag.ENEMY)) {
      if (!entity.active) continue;
      if (entity.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD) {
        this.activeBossId = entity.id as number;
        return entity;
      }
    }
    return null;
  }

  private clearExistingBoss(): void {
    const registry = this.getRegistry();
    if (registry) {
      const doomed: number[] = [];
      for (const entity of registry.getByTag(Tag.ENEMY)) {
        if (entity.active && entity.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD) {
          doomed.push(entity.id as number);
        }
      }
      for (const id of doomed) registry.destroyEntity(id);
    }
    this.activeBossId = null;
    this.publishBoss(0, 0, 0);
  }

  private isHostile(entity: Entity): boolean {
    if (!entity.active || entity.hasTag(Tag.PROJECTILE)) return false;
    return entity.getComponent<IdentityData>(ComponentType.Identity)?.variant !== EnemyTypes.DAEMON;
  }

  private countHostiles(): number {
    const registry = this.getRegistry();
    if (!registry) return 0;
    let n = 0;
    for (const entity of registry.getByTag(Tag.ENEMY)) if (this.isHostile(entity)) n++;
    return n;
  }

  private sweepStragglers(): void {
    const registry = this.getRegistry();
    if (!registry) return;
    const doomed: number[] = [];
    for (const entity of registry.getByTag(Tag.ENEMY)) if (this.isHostile(entity)) doomed.push(entity.id as number);
    for (const id of doomed) registry.destroyEntity(id);
  }

  teardown(): void {
    this.stop();
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
