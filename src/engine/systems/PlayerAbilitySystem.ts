import {
  IGameSystem,
  IEntitySpawner,
  IEntityRegistry,
  IGameEventService,
  IFastEventService,
  IInputService,
} from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { Tag, Faction } from '@/engine/ecs/types';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { RenderModel } from '@/engine/ecs/components/RenderModel';
import { LifetimeData } from '@/engine/ecs/components/LifetimeData';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { GameStream } from '@/engine/state/GameStream';
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { FXCode } from '@/engine/signals/FastEventBus';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { InputSystem } from './InputSystem';
import { HealthSystem } from './HealthSystem';
import * as THREE from 'three';

const PURGE_OFFSET = 1.2;
const OVERDRIVE_DURATION = 5.5;
const OVERDRIVE_HITSTOP_MS = 70;
const OVERDRIVE_GHOST_DAEMONS = 2;
const MAX_CLEAR_FX_BURSTS = 12;
const DASH_SLIPSTREAM_DURATION = 0.35;

interface PurgeState {
  active: boolean;
  shotsRemaining: number;
  currentAngle: number;
  accumulator: number;
}

interface DashSlipstreamState {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  remaining: number;
  duration: number;
}

export class PlayerAbilitySystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private purgeState: PurgeState = {
    active: false,
    shotsRemaining: 0,
    currentAngle: 0,
    accumulator: 0,
  };
  private dashSlipstream: DashSlipstreamState = {
    active: false,
    fromX: 0,
    fromY: 0,
    toX: 0,
    toY: 0,
    remaining: 0,
    duration: DASH_SLIPSTREAM_DURATION,
  };
  private tempColor = new THREE.Color();

  private overdriveActive: boolean = false;
  private overdriveRemaining: number = 0;
  /** Temporary ghost daemons spawned by the current surge (dismissed if it ends early). */
  private ghostDaemonIds: number[] = [];
  private isEmittingOverdrive: boolean = false;
  private input: IInputService | null = null;
  private fastBus: IFastEventService | null = null;

  constructor(
    private registry: IEntityRegistry,
    private spawner: IEntitySpawner,
    private events: IGameEventService,
    input?: IInputService,
    fastBus?: IFastEventService
  ) {
    this.input = input ?? this.tryGetInput();
    this.fastBus = fastBus ?? this.tryGetFastBus();

    this.unsubs.push(
      this.events.subscribe(GameEvents.UPGRADE_SELECTED, (p) => {
        if (p.option === 'PURGE') this.triggerPurge();
        if (p.option === 'NOVA') this.triggerNova();
        if (p.option === 'DAEMON_ORBITAL') this.triggerDaemonOrbital();
      })
    );

    // Allow external UI / HUD triggers of OVERDRIVE_ACTIVATED when OVERDRIVE >= 100
    this.unsubs.push(
      this.events.subscribe(GameEvents.OVERDRIVE_ACTIVATED, (p) => {
        if (this.isEmittingOverdrive || this.overdriveActive) return;
        if (GameStream.get('OVERDRIVE') < 100) return;
        if (!HealthSystem.isPlayerAlive()) return;
        this.activateOverdrive(false, p?.duration ?? OVERDRIVE_DURATION);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PLAYER_DASH, (p) => {
        const dx = p.toX - p.fromX;
        const dy = p.toY - p.fromY;
        const dashAngle = Math.hypot(dx, dy) > 0.001 ? Math.atan2(dy, dx) : 0;
        const midX = (p.fromX + p.toX) * 0.5;
        const midY = (p.fromY + p.toY) * 0.5;

        // Store 0.35s electric cyan Phase Dash slipstream corridor for TelegraphBuffer
        this.dashSlipstream.active = true;
        this.dashSlipstream.fromX = p.fromX;
        this.dashSlipstream.fromY = p.fromY;
        this.dashSlipstream.toX = p.toX;
        this.dashSlipstream.toY = p.toY;
        this.dashSlipstream.remaining = DASH_SLIPSTREAM_DURATION;
        this.dashSlipstream.duration = DASH_SLIPSTREAM_DURATION;

        this.events.emit(GameEvents.SHOCKWAVE, {
          x: p.toX,
          y: p.toY,
          radius: 14,
          color: '#00F0FF',
          intensity: 1.35,
        });

        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'DASH_STREAKS',
          x: p.fromX,
          y: p.fromY,
          angle: dashAngle,
        });
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'DASH_STREAKS',
          x: midX,
          y: midY,
          angle: dashAngle,
        });
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'DASH_STREAKS',
          x: p.toX,
          y: p.toY,
          angle: dashAngle,
        });
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GAME_START, () => {
        this.resetAbilities();
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GAME_OVER, () => {
        this.resetAbilities();
      })
    );

    // A dead ship can't sustain a surge: overdrive ends the instant the player dies
    this.unsubs.push(
      this.events.subscribe(GameEvents.PLAYER_DIED, () => {
        this.endOverdrive(true);
      })
    );
  }

  update(delta: number, _time: number): void {
    if (!this.input) this.input = this.tryGetInput();
    if (!this.fastBus) this.fastBus = this.tryGetFastBus();

    // Emit active Phase Dash slipstream corridor via TelegraphBuffer (after BehaviorSystem clears frame)
    if (this.dashSlipstream.active) {
      const s = this.dashSlipstream;
      const t = Math.max(0, Math.min(1, s.remaining / s.duration));
      const fade = Math.pow(t, 1.15);
      if (Math.hypot(s.toX - s.fromX, s.toY - s.fromY) > 0.05) {
        TelegraphBuffer.pushLane({
          x1: s.fromX,
          y1: s.fromY,
          x2: s.toX,
          y2: s.toY,
          width: 1.35 * (0.55 + 0.45 * fade),
          color: '#00F0FF',
          opacity: 0.88 * fade,
        });
        TelegraphBuffer.pushTether({
          x1: s.fromX,
          y1: s.fromY,
          x2: s.toX,
          y2: s.toY,
          color: '#00F0FF',
          opacity: 1.0 * fade,
        });
      }
      s.remaining -= delta;
      if (s.remaining <= 0) {
        s.active = false;
        s.remaining = 0;
      }
    }

    // Poll Overdrive input (KeyQ or Middle-Click)
    const inputSys = this.input as Partial<InputSystem> | null;
    const wantsOverdrive =
      inputSys && typeof inputSys.consumeOverdriveRequest === 'function'
        ? inputSys.consumeOverdriveRequest()
        : false;

    const playerAlive = HealthSystem.isPlayerAlive();

    if (
      wantsOverdrive &&
      !this.overdriveActive &&
      playerAlive &&
      GameStream.get('OVERDRIVE') >= 100 &&
      GameStream.get('SYSTEM_INTEGRITY') > 0
    ) {
      this.activateOverdrive(true, OVERDRIVE_DURATION);
    }

    // Safety net: never let a surge run on a dead ship (covers any path that skipped PLAYER_DIED)
    if (this.overdriveActive && !playerAlive) {
      this.endOverdrive(true);
    }

    // Drain active Overdrive Surge from 100 -> 0 over duration
    if (this.overdriveActive) {
      this.overdriveRemaining -= delta;
      if (this.overdriveRemaining <= 0) {
        this.endOverdrive(false);
      } else {
        const pct = Math.max(
          0,
          Math.min(100, (this.overdriveRemaining / OVERDRIVE_DURATION) * 100)
        );
        GameStream.set('OVERDRIVE', pct);
      }
    }

    if (this.purgeState.active) {
      const player = this.getPlayerEntity();
      if (player) {
        const t = player.getComponent<TransformData>(ComponentType.Transform);
        if (t) this.processPurgeFrame(delta, t.x, t.y);
      }
    }
  }

  private activateOverdrive(shouldEmitEvent: boolean, duration: number): void {
    const activeDuration = duration > 0 ? duration : OVERDRIVE_DURATION;
    this.overdriveActive = true;
    this.overdriveRemaining = activeDuration;
    GameStream.set('OVERDRIVE_ACTIVE', 1);
    GameStream.set('OVERDRIVE', 100);

    // 1. Clear all active enemy projectiles
    const enemyProjectiles: { id: number; x: number; y: number }[] = [];
    for (const proj of this.registry.getByTag(Tag.PROJECTILE)) {
      if (!proj.active || !proj.hasTag(Tag.ENEMY)) continue;
      const pt = proj.getComponent<TransformData>(ComponentType.Transform);
      enemyProjectiles.push({
        id: proj.id as number,
        x: pt?.x ?? 0,
        y: pt?.y ?? 0,
      });
    }

    let fxCount = 0;
    for (const proj of enemyProjectiles) {
      this.registry.destroyEntity(proj.id);
      if (fxCount < MAX_CLEAR_FX_BURSTS) {
        if (this.fastBus) {
          this.fastBus.spawnFX(FXCode.IMPACT_WHITE, proj.x, proj.y, 0);
        } else {
          this.events.emit(GameEvents.SPAWN_FX, {
            type: 'IMPACT_WHITE',
            x: proj.x,
            y: proj.y,
            angle: 0,
          });
        }
        fxCount++;
      }
    }

    // 2. 70ms hitstop + screen shockwave + camera trauma
    if (this.fastBus) {
      this.fastBus.hitStop(OVERDRIVE_HITSTOP_MS);
      this.fastBus.camShake(0.45);
    } else {
      this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.45 });
    }

    const player = this.getPlayerEntity();
    const pTrans = player?.getComponent<TransformData>(ComponentType.Transform);
    const originX = pTrans?.x ?? 0;
    const originY = pTrans?.y ?? 0;

    this.events.emit(GameEvents.SHOCKWAVE, {
      x: originX,
      y: originY,
      radius: 24,
      color: '#00F0FF',
      intensity: 1.45,
    });

    if (this.fastBus) {
      this.fastBus.spawnFX(FXCode.EMP_SHATTER, originX, originY, 0);
      this.fastBus.spawnFX(FXCode.DASH_BURST, originX, originY, 0);
    } else {
      this.events.emit(GameEvents.SPAWN_FX, {
        type: 'EMP_SHATTER',
        x: originX,
        y: originY,
        angle: 0,
      });
    }

    // 3. Emit OVERDRIVE_ACTIVATED (AudioDirector plays fx_overdrive_activate)
    if (shouldEmitEvent) {
      this.isEmittingOverdrive = true;
      try {
        this.events.emit(GameEvents.OVERDRIVE_ACTIVATED, {
          duration: activeDuration,
        });
      } finally {
        this.isEmittingOverdrive = false;
      }
    }

    // 4. Spawn 2 temporary Ghost Daemons via SPAWN_DAEMON and ensure Lifetime expiration
    const existingDaemons = new Set<number>();
    for (const ally of this.registry.getByTag(Tag.PLAYER)) {
      if (!ally.active) continue;
      const id = ally.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant === EnemyTypes.DAEMON) {
        existingDaemons.add(ally.id as number);
      }
    }

    for (let i = 0; i < OVERDRIVE_GHOST_DAEMONS; i++) {
      this.events.emit(GameEvents.SPAWN_DAEMON, {
        temporary: true,
        duration: activeDuration,
      });
    }

    this.ghostDaemonIds.length = 0;
    for (const ally of this.registry.getByTag(Tag.PLAYER)) {
      if (!ally.active || existingDaemons.has(ally.id as number)) continue;
      const id = ally.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant !== EnemyTypes.DAEMON) continue;
      this.ghostDaemonIds.push(ally.id as number);

      if (!ally.hasComponent(ComponentType.Lifetime)) {
        ally.addComponent(new LifetimeData(activeDuration, activeDuration));
        this.registry.updateCache(ally);
      }
      const model = ally.getComponent<RenderModel>(ComponentType.RenderModel);
      if (model) {
        model.r = 0.0;
        model.g = 0.94;
        model.b = 1.0;
      }
    }
  }

  private triggerDaemonOrbital(): void {
    this.events.emit(GameEvents.SPAWN_DAEMON, { temporary: false });
    const player = this.getPlayerEntity();
    const t = player?.getComponent<TransformData>(ComponentType.Transform);
    if (t) {
      this.events.emit(GameEvents.SHOCKWAVE, {
        x: t.x,
        y: t.y,
        radius: 8,
        color: '#00F0FF', // player-side ability: reserved cyan, never enemy-bullet pink
        intensity: 0.7,
      });
      this.events.emit(GameEvents.SPAWN_FX, {
        type: 'REBOOT_HEAL',
        x: t.x,
        y: t.y,
        angle: 0,
      });
    }
  }

  private triggerPurge() {
    this.purgeState = {
      active: true,
      shotsRemaining: 180,
      currentAngle: 0,
      accumulator: 0,
    };
    GameStream.set('PLAYER_PURGE_ACTIVE', 1);
    const player = this.getPlayerEntity();
    if (player) {
      const t = player.getComponent<TransformData>(ComponentType.Transform);
      if (t) {
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'PURGE_BLAST',
          x: t.x,
          y: t.y,
          angle: 0,
        });
        this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.5 });
      }
    }
  }

  private triggerNova() {
    const player = this.getPlayerEntity();
    if (player) {
      const t = player.getComponent<TransformData>(ComponentType.Transform);
      if (t) {
        const BURST_COUNT = 72;
        const BURST_SPEED = 24;

        for (let i = 0; i < BURST_COUNT; i++) {
          const angle = (i / BURST_COUNT) * Math.PI * 2;
          const startX = t.x + Math.cos(angle) * PURGE_OFFSET;
          const startY = t.y + Math.sin(angle) * PURGE_OFFSET;
          const vx = Math.cos(angle) * BURST_SPEED;
          const vy = Math.sin(angle) * BURST_SPEED;

          const bullet = this.spawner.spawnProjectile(
            startX,
            startY,
            vx,
            vy,
            Faction.FRIENDLY,
            2.4,
            50,
            WeaponIDs.PLAYER_PURGE,
            undefined,
            { scaleX: 1.5, scaleY: 1.5 }
          );

          this.tempColor.setHSL(i / BURST_COUNT, 1.0, 0.5);

          const model = bullet.getComponent<RenderModel>(
            ComponentType.RenderModel
          );
          if (model) {
            model.r = this.tempColor.r;
            model.g = this.tempColor.g;
            model.b = this.tempColor.b;
          }
        }

        this.events.emit(GameEvents.SHOCKWAVE, {
          x: t.x,
          y: t.y,
          radius: 16,
          color: '#E8FFFF',
          intensity: 0.95,
        });
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'PURGE_BLAST',
          x: t.x,
          y: t.y,
          angle: 0,
        });
        this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.4 });
      }
    }
  }

  private processPurgeFrame(delta: number, originX: number, originY: number) {
    const ANGLE_INCREMENT = 0.4;
    const SPEED = 24;
    const DAMAGE = 50;
    const LIFE = 2.4;
    const FIRE_RATE = 164;
    this.purgeState.accumulator += delta * FIRE_RATE;
    while (this.purgeState.accumulator >= 1.0) {
      this.purgeState.accumulator -= 1.0;
      if (this.purgeState.shotsRemaining <= 0) {
        this.purgeState.active = false;
        GameStream.set('PLAYER_PURGE_ACTIVE', 0);
        this.events.emit(GameEvents.PURGE_COMPLETE, null);
        break;
      }
      const angle = this.purgeState.currentAngle;
      const startX = originX + Math.cos(angle) * PURGE_OFFSET;
      const startY = originY + Math.sin(angle) * PURGE_OFFSET;
      const vx = Math.cos(angle) * SPEED;
      const vy = Math.sin(angle) * SPEED;
      const bullet = this.spawner.spawnProjectile(
        startX,
        startY,
        vx,
        vy,
        Faction.FRIENDLY,
        LIFE,
        DAMAGE,
        WeaponIDs.PLAYER_PURGE
      );

      this.tempColor.setHSL((this.purgeState.currentAngle * 0.15) % 1.0, 1.0, 0.5);
      const model = bullet.getComponent<RenderModel>(ComponentType.RenderModel);
      if (model) {
        model.r = this.tempColor.r;
        model.g = this.tempColor.g;
        model.b = this.tempColor.b;
      }

      if (this.purgeState.shotsRemaining % 5 === 0) {
        this.events.emit(GameEvents.PLAY_SOUND, {
          key: 'fx_player_fire',
          x: originX,
        });
      }
      this.purgeState.currentAngle += ANGLE_INCREMENT;
      this.purgeState.shotsRemaining--;
    }
  }

  /**
   * Ends an active surge. `dismissGhosts` also removes the temporary ghost daemons it summoned
   * (used when the surge is cut short by death / arena reset rather than expiring naturally).
   */
  public endOverdrive(dismissGhosts: boolean): void {
    if (dismissGhosts) this.dismissGhostDaemons();
    this.ghostDaemonIds.length = 0;
    if (!this.overdriveActive) return;
    this.overdriveActive = false;
    this.overdriveRemaining = 0;
    GameStream.set('OVERDRIVE', 0);
    GameStream.set('OVERDRIVE_ACTIVE', 0);
    this.events.emit(GameEvents.OVERDRIVE_ENDED, null);
  }

  public isOverdriveActive(): boolean {
    return this.overdriveActive;
  }

  private dismissGhostDaemons(): void {
    for (let i = 0; i < this.ghostDaemonIds.length; i++) {
      const ghost = this.registry.getEntity(this.ghostDaemonIds[i]);
      if (!ghost || !ghost.active) continue;
      const id = ghost.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant !== EnemyTypes.DAEMON || !ghost.hasComponent(ComponentType.Lifetime)) continue;
      const t = ghost.getComponent<TransformData>(ComponentType.Transform);
      if (t && this.fastBus) this.fastBus.spawnFX(FXCode.IMPACT_WHITE, t.x, t.y, 0);
      this.registry.destroyEntity(ghost.id);
    }
    this.ghostDaemonIds.length = 0;
  }

  /** Cancels every active ability (surge, purge, dash slipstream) — used by GAME_OVER and arena resets. */
  public resetAbilities(): void {
    this.endOverdrive(true);
    this.overdriveActive = false;
    this.overdriveRemaining = 0;
    this.purgeState.active = false;
    this.purgeState.shotsRemaining = 0;
    this.purgeState.accumulator = 0;
    this.dashSlipstream.active = false;
    this.dashSlipstream.remaining = 0;
    GameStream.set('OVERDRIVE_ACTIVE', 0);
    GameStream.set('PLAYER_PURGE_ACTIVE', 0);
  }

  private getPlayerEntity() {
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id && id.variant === 'PLAYER') return p;
    }
    return null;
  }

  private tryGetInput(): IInputService | null {
    try {
      return ServiceLocator.getInputService();
    } catch {
      return null;
    }
  }

  private tryGetFastBus(): IFastEventService | null {
    try {
      return ServiceLocator.getFastEventBus();
    } catch {
      return null;
    }
  }

  teardown(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.resetAbilities();
  }
}
