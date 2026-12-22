import {
  IGameSystem,
  IInputService,
  IEntityRegistry,
  IInteractionSystem,
  IVitalsRead,
  IPlayerMutator,
  IGameEventService,
  IFastEventService,
} from '@/engine/interfaces';
import { Tag } from '@/engine/ecs/types';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { GameStream } from '@/engine/state/GameStream';
import { GameEvents } from '@/engine/signals/GameEvents';
import { FXCode } from '@/engine/signals/FastEventBus';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { getActiveScenarioModifiers } from '@/engine/config/Scenarios';
import { InputSystem } from './InputSystem';
import { runModifiers } from '@/engine/run/runModifiers';
import { Entity } from '@/engine/ecs/Entity';

const BASE_DASH_COOLDOWN = 1.8;
const IDENTITY_ONLINE_CD_MULT = 0.75;
const DASH_IFRAME_DURATION = 0.18;
const DASH_BURST_DISTANCE = 4.5;
const DASH_EMP_BASE_RADIUS = 2.2;
const DASH_OVERDRIVE_PER_BULLET = 3;
const DASH_SCORE_PER_BULLET = 50;
const DASH_TRAUMA = 0.15;
const DASH_HOLD_DURATION = 0.12;
const DASH_OFFSET_DECAY_RATE = 8.0;
const BOUNDS_PADDING = 0.6;

export class PlayerMovementSystem implements IGameSystem {
  private static activeInstance: PlayerMovementSystem | null = null;

  private dashCooldown: number = 0;
  private dashMaxCooldown: number = BASE_DASH_COOLDOWN;
  private invulnTimer: number = 0;
  private dashHoldTimer: number = 0;
  private dashOffsetX: number = 0;
  private dashOffsetY: number = 0;

  private prevCursorX: number = 0;
  private prevCursorY: number = 0;
  private hasPrevCursor: boolean = false;
  private lastMoveDirX: number = 0;
  private lastMoveDirY: number = 1;

  private events: IGameEventService | null = null;
  private fastBus: IFastEventService | null = null;
  private unsubs: (() => void)[] = [];

  constructor(
    private input: IInputService,
    private registry: IEntityRegistry,
    private interaction: IInteractionSystem,
    private vitals: IVitalsRead & Partial<IPlayerMutator>,
    events?: IGameEventService,
    fastBus?: IFastEventService
  ) {
    PlayerMovementSystem.activeInstance = this;
    this.events = events ?? this.tryGetEvents();
    this.fastBus = fastBus ?? this.tryGetFastBus();

    if (this.events) {
      this.unsubs.push(
        this.events.subscribe(GameEvents.GAME_START, () => {
          this.reset();
        })
      );
    }

    this.reset();
  }

  public static isPlayerInvulnerable(): boolean {
    return PlayerMovementSystem.activeInstance?.isPlayerInvulnerable() ?? false;
  }

  public isPlayerInvulnerable(): boolean {
    return this.invulnTimer > 0;
  }

  public reset(): void {
    this.dashCooldown = 0;
    this.dashMaxCooldown = BASE_DASH_COOLDOWN;
    this.invulnTimer = 0;
    this.dashHoldTimer = 0;
    this.dashOffsetX = 0;
    this.dashOffsetY = 0;
    this.hasPrevCursor = false;
    GameStream.set('DASH_COOLDOWN', 0);
  }

  update(delta: number, _time: number): void {
    if (!this.events) this.events = this.tryGetEvents();
    if (!this.fastBus) this.fastBus = this.tryGetFastBus();

    // Tick cooldown & i-frame timers
    if (this.dashCooldown > 0) {
      this.dashCooldown = Math.max(0, this.dashCooldown - delta);
      const normalized =
        this.dashCooldown > 0
          ? Math.min(1, this.dashCooldown / Math.max(0.001, this.dashMaxCooldown))
          : 0;
      GameStream.set('DASH_COOLDOWN', normalized);
    } else if (GameStream.get('DASH_COOLDOWN') !== 0) {
      GameStream.set('DASH_COOLDOWN', 0);
    }

    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - delta);
    }

    const playerEntity = this.getPlayerEntity();
    if (!playerEntity) return;

    const transform = playerEntity.getComponent<TransformData>(ComponentType.Transform);
    const health = playerEntity.getComponent<HealthData>(ComponentType.Health);
    const cursor = this.input.getCursor();

    // Track last non-zero cursor movement vector for dash direction
    if (this.hasPrevCursor) {
      const dx = cursor.x - this.prevCursorX;
      const dy = cursor.y - this.prevCursorY;
      const distSq = dx * dx + dy * dy;
      if (distSq > 0.0004) {
        const inv = 1 / Math.sqrt(distSq);
        this.lastMoveDirX = dx * inv;
        this.lastMoveDirY = dy * inv;
      }
    } else {
      this.hasPrevCursor = true;
    }
    this.prevCursorX = cursor.x;
    this.prevCursorY = cursor.y;

    // Decay burst offset smoothly back toward cursor after peak blink window
    if (this.dashHoldTimer > 0) {
      this.dashHoldTimer = Math.max(0, this.dashHoldTimer - delta);
    } else if (this.dashOffsetX !== 0 || this.dashOffsetY !== 0) {
      const decay = Math.exp(-delta * DASH_OFFSET_DECAY_RATE);
      this.dashOffsetX *= decay;
      this.dashOffsetY *= decay;
      if (Math.abs(this.dashOffsetX) < 0.01) this.dashOffsetX = 0;
      if (Math.abs(this.dashOffsetY) < 0.01) this.dashOffsetY = 0;
    }

    if (transform) {
      const targetPos = this.clampToViewport(
        cursor.x + this.dashOffsetX,
        cursor.y + this.dashOffsetY
      );
      transform.x = targetPos.x;
      transform.y = targetPos.y;
    }

    const isDead = this.vitals.isGameOver || this.vitals.playerHealth <= 0;

    // Consume Phase Dash request (Right-Click or Space)
    const inputSys = this.input as Partial<InputSystem>;
    const wantsDash =
      typeof inputSys.consumeDashRequest === 'function'
        ? inputSys.consumeDashRequest()
        : false;

    if (wantsDash && !isDead && this.dashCooldown <= 0 && transform) {
      this.executePhaseDash(transform, cursor);
    }

    // Mirror i-frame state (dash + post-hit) onto player HealthData for ECS consumers & PlayerActor
    if (health) {
      health.invincibilityTime = Math.max(this.invulnTimer, GameStream.get('PLAYER_INVULN'));
    }

    if (isDead) return;

    const stateComp = playerEntity.getComponent<AIStateData>(ComponentType.State);
    if (stateComp) {
      stateComp.current =
        this.interaction.repairState !== 'IDLE' ? 'REBOOTING' : 'ACTIVE';
    }
  }

  private executePhaseDash(
    transform: TransformData,
    cursor: { x: number; y: number }
  ): void {
    const fromX = transform.x;
    const fromY = transform.y;

    const dirX = this.lastMoveDirX;
    const dirY = this.lastMoveDirY;
    const dashAngle = Math.atan2(dirY, dirX);

    const arrival = this.clampToViewport(
      fromX + dirX * DASH_BURST_DISTANCE,
      fromY + dirY * DASH_BURST_DISTANCE
    );
    const toX = arrival.x;
    const toY = arrival.y;

    transform.prevX = fromX;
    transform.prevY = fromY;
    transform.x = toX;
    transform.y = toY;

    this.dashOffsetX = toX - cursor.x;
    this.dashOffsetY = toY - cursor.y;
    this.dashHoldTimer = DASH_HOLD_DURATION;
    this.invulnTimer = DASH_IFRAME_DURATION;

    // Cooldown calculation (-25% when IDENTITY panel is online & unhijacked)
    const identityOnline =
      GameStream.get('PANEL_DEAD_IDENTITY') === 0 &&
      GameStream.get('PANEL_HIJACKED_IDENTITY') === 0;
    this.dashMaxCooldown =
      BASE_DASH_COOLDOWN * (identityOnline ? IDENTITY_ONLINE_CD_MULT : 1) * runModifiers.dashCooldownMult;
    this.dashCooldown = this.dashMaxCooldown;
    GameStream.set('DASH_COOLDOWN', 1);

    // Vaporize enemy projectiles within EMP arrival radius
    const empRadius =
      DASH_EMP_BASE_RADIUS * getActiveScenarioModifiers().empRadiusMult;
    const empRadiusSq = empRadius * empRadius;
    const toDestroy: { entity: Entity; x: number; y: number }[] = [];

    for (const proj of this.registry.getByTag(Tag.PROJECTILE)) {
      if (!proj.active || !proj.hasTag(Tag.ENEMY)) continue;
      const pt = proj.getComponent<TransformData>(ComponentType.Transform);
      if (!pt) continue;
      const dx = pt.x - toX;
      const dy = pt.y - toY;
      if (dx * dx + dy * dy <= empRadiusSq) {
        toDestroy.push({ entity: proj, x: pt.x, y: pt.y });
      }
    }

    const clearedBullets = toDestroy.length;
    for (const item of toDestroy) {
      this.registry.destroyEntity(item.entity.id);
      if (this.fastBus) {
        this.fastBus.spawnFX(FXCode.CLASH_YELLOW, item.x, item.y, dashAngle);
      } else if (this.events) {
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'CLASH_YELLOW',
          x: item.x,
          y: item.y,
          angle: dashAngle,
        });
      }
    }

    if (clearedBullets > 0) {
      // Award +3 Overdrive & +50 score per vaporized projectile
      if (GameStream.get('OVERDRIVE_ACTIVE') === 0) {
        const currentOd = GameStream.get('OVERDRIVE');
        GameStream.set(
          'OVERDRIVE',
          Math.min(100, currentOd + clearedBullets * DASH_OVERDRIVE_PER_BULLET)
        );
      }
      if (typeof this.vitals.addScore === 'function') {
        this.vitals.addScore(clearedBullets * DASH_SCORE_PER_BULLET);
      }
    }

    // Emit VFX, Shockwave, Trauma, and PLAYER_DASH (AudioDirector plays fx_dash_blink)
    if (this.fastBus) {
      this.fastBus.spawnFX(FXCode.DASH_BURST, fromX, fromY, dashAngle);
      this.fastBus.spawnFX(FXCode.DASH_BURST, toX, toY, dashAngle);
      this.fastBus.camShake(DASH_TRAUMA);
    } else if (this.events) {
      this.events.emit(GameEvents.SPAWN_FX, {
        type: 'DASH_BURST',
        x: toX,
        y: toY,
        angle: dashAngle,
      });
      this.events.emit(GameEvents.TRAUMA_ADDED, { amount: DASH_TRAUMA });
    }

    if (this.events) {
      this.events.emit(GameEvents.SHOCKWAVE, {
        x: toX,
        y: toY,
        radius: empRadius,
        color: '#00F0FF',
        intensity: clearedBullets > 0 ? 0.9 : 0.65,
      });
      this.events.emit(GameEvents.PLAYER_DASH, {
        fromX,
        fromY,
        toX,
        toY,
        clearedBullets,
      });
    }
  }

  private clampToViewport(x: number, y: number): { x: number; y: number } {
    const vp = ViewportHelper.viewport;
    const halfW = vp.width * 0.5 - BOUNDS_PADDING;
    const halfH = vp.height * 0.5 - BOUNDS_PADDING;
    if (halfW > 1 && halfH > 1) {
      return {
        x: Math.max(-halfW, Math.min(halfW, x)),
        y: Math.max(-halfH, Math.min(halfH, y)),
      };
    }
    return { x, y };
  }

  private getPlayerEntity(): Entity | null {
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant === 'PLAYER') {
        return p;
      }
    }
    return null;
  }

  private tryGetEvents(): IGameEventService | null {
    try {
      return ServiceLocator.getGameEventBus();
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
    this.reset();
    if (PlayerMovementSystem.activeInstance === this) {
      PlayerMovementSystem.activeInstance = null;
    }
  }
}
