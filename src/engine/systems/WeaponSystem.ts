import {
  IGameSystem,
  IEntitySpawner,
  IVitalsRead,
  IWeaponStateRead,
  IEntityRegistry,
  IGameEventService,
  IPhysicsSystem,
  IInputService,
} from '@/engine/interfaces';
import { Tag, Faction } from '@/engine/ecs/types';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { RenderModel } from '@/engine/ecs/components/RenderModel';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TargetData } from '@/engine/ecs/components/TargetData';
import { GameEvents } from '@/engine/signals/GameEvents';
import { ComponentType } from '@/engine/ecs/ComponentType';
import {
  calculateSpitterShot,
  calculateSnifferShots,
  ShotDef,
} from '@/engine/handlers/weapons/WeaponLogic';
import {
  setProjectileMeta,
  pruneInactiveProjectileMeta,
  clearAllProjectileMeta,
} from '@/engine/handlers/combat/CombatHandlers';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { WeaponIDs } from '@/engine/config/Identifiers';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { InputSystem } from './InputSystem';
import { Query } from '@/engine/ecs/Query';
import { Entity } from '@/engine/ecs/Entity';

const BASE_AUTO_RANGE = 24;
const PRECISION_LOCK_RANGE = 32;
const TWIN_BARREL_OFFSET = 0.28;
const OVERDRIVE_RATE_MULT = 2.0;
const PRECISION_RATE_MULT = 1.25;
const OVERDRIVE_SPREAD_RAD = 0.11;
const PRECISION_SPREAD_RAD = 0.045;
const ART_ONLINE_MULT = 1.2;
const SOCIAL_ONLINE_MULT = 1.25;
const PIERCE_ADDITIONAL_HITS = 2; // Hits up to 3 enemies total (1 initial + 2 pierces)

export class WeaponSystem implements IGameSystem {
  private lastSpitterTime = -10;
  private lastSnifferTime = -10;

  private projectileQuery = new Query({
    all: [ComponentType.Projectile, ComponentType.Transform, ComponentType.Motion],
  });
  private queryBuffer = new Int32Array(SYS_LIMITS.MAX_COLLISION_RESULTS);

  private targetCache = { x: 0, y: 0, valid: false };
  private originCache = { x: 0, y: 0 };
  private spitterOut: ShotDef = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    damage: 0,
    life: 0,
    configId: WeaponIDs.PLAYER_SPITTER,
    isHoming: false,
  };
  private snifferOut: ShotDef[] = Array.from({ length: 8 }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    damage: 0,
    life: 0,
    configId: WeaponIDs.PLAYER_SNIFFER,
    isHoming: true,
  }));
  private snifferStateScratch = {
    capacityLevel: 0,
    damageLevel: 0,
    rateLevel: 0,
  };

  private input: IInputService | null = null;
  private prevCursorX = 0;
  private prevCursorY = 0;
  private hasPrevCursor = false;
  private aimDirX = 0;
  private aimDirY = 1;

  constructor(
    private spawner: IEntitySpawner,
    private registry: IEntityRegistry,
    private playerState: IVitalsRead & IWeaponStateRead,
    private events: IGameEventService,
    private physics: IPhysicsSystem,
    input?: IInputService
  ) {
    this.input = input ?? this.tryGetInput();
  }

  update(delta: number, time: number): void {
    if (!this.input) this.input = this.tryGetInput();
    if (time < this.lastSpitterTime) this.lastSpitterTime = -10;
    if (time < this.lastSnifferTime) this.lastSnifferTime = -10;

    this.updateAimVector();
    this.updateProjectiles(delta);
    pruneInactiveProjectileMeta();

    const isDead =
      this.playerState.isGameOver || this.playerState.playerHealth <= 0;
    if (isDead) return;

    this.handleAutoFire(time);
  }

  private updateAimVector(): void {
    if (!this.input) return;
    const cursor = this.input.getCursor();
    if (this.hasPrevCursor) {
      const dx = cursor.x - this.prevCursorX;
      const dy = cursor.y - this.prevCursorY;
      const distSq = dx * dx + dy * dy;
      if (distSq > 0.0004) {
        const inv = 1 / Math.sqrt(distSq);
        this.aimDirX = dx * inv;
        this.aimDirY = dy * inv;
      }
    } else {
      this.hasPrevCursor = true;
    }
    this.prevCursorX = cursor.x;
    this.prevCursorY = cursor.y;
  }

  private updateProjectiles(delta: number) {
    const projectiles = this.registry.query(this.projectileQuery);
    for (const p of projectiles) {
      if (!p.active) continue;
      const transform = p.getComponent<TransformData>(ComponentType.Transform)!;
      const motion = p.getComponent<MotionData>(ComponentType.Motion)!;

      transform.prevX = transform.x;
      transform.prevY = transform.y;
      transform.prevRotation = transform.rotation;

      transform.x += motion.vx * delta;
      transform.y += motion.vy * delta;
    }
  }

  private isPanelOnline(panel: 'ART' | 'SOCIAL'): boolean {
    return (
      GameStream.get(`PANEL_DEAD_${panel}` as StreamKey) === 0 &&
      GameStream.get(`PANEL_HIJACKED_${panel}` as StreamKey) === 0 &&
      GameStream.get(`PANEL_HEALTH_${panel}` as StreamKey) > 0
    );
  }

  private isLeftMouseDown(): boolean {
    if (!this.input) return false;
    const concrete = this.input as Partial<InputSystem>;
    if (typeof concrete.isLeftMouseDown === 'boolean') {
      return concrete.isLeftMouseDown;
    }
    return this.input.isPressed('FIRE');
  }

  private handleAutoFire(time: number) {
    const playerEntity = this.getPlayerEntity();
    if (!playerEntity) return;

    const stateComp = playerEntity.getComponent<AIStateData>(ComponentType.State);
    if (
      !stateComp ||
      (stateComp.current !== AI_STATE.ACTIVE &&
        stateComp.current !== AI_STATE.REBOOTING)
    )
      return;

    const transform = playerEntity.getComponent<TransformData>(
      ComponentType.Transform
    );
    if (!transform) return;

    // Read Overdrive & OS panel buffs from GameStream
    const overdriveActive = GameStream.get('OVERDRIVE_ACTIVE') > 0;
    const artOnline = this.isPanelOnline('ART');
    const artOverclock = GameStream.get('PANEL_OVERCLOCK_ART') > 0;
    const videoOverclock = GameStream.get('PANEL_OVERCLOCK_VIDEO') > 0;
    const socialOnline = this.isPanelOnline('SOCIAL');

    const precisionMode = this.isLeftMouseDown();
    const spitterRange = precisionMode ? PRECISION_LOCK_RANGE : BASE_AUTO_RANGE;
    const snifferRange = socialOnline
      ? BASE_AUTO_RANGE * SOCIAL_ONLINE_MULT
      : BASE_AUTO_RANGE;

    const hasSpitterTarget = this.acquireTarget(
      transform,
      spitterRange,
      precisionMode
    );
    const hasSnifferTarget =
      hasSpitterTarget ||
      this.hasAnyEnemyInRange(transform, snifferRange);

    if (!hasSpitterTarget && !hasSnifferTarget) return;

    const weapons = this.playerState.getWeaponState();
    const spitterState = weapons.spitter;
    const snifferState = weapons.sniffer;

    const pVisual = playerEntity.getComponent<RenderTransform>(
      ComponentType.RenderTransform
    );

    this.originCache.x = transform.x;
    this.originCache.y = transform.y;

    const pierceRemaining =
      overdriveActive || artOverclock ? PIERCE_ADDITIONAL_HITS : 0;
    const preventSplit = overdriveActive;

    // SPITTER
    if (hasSpitterTarget) {
      let spitterInterval = this.getSpitterInterval(spitterState.rateLevel);
      if (artOnline) spitterInterval /= ART_ONLINE_MULT;
      if (precisionMode) spitterInterval /= PRECISION_RATE_MULT;
      if (overdriveActive) spitterInterval /= OVERDRIVE_RATE_MULT;

      if (time >= this.lastSpitterTime + spitterInterval) {
        calculateSpitterShot(
          this.originCache,
          this.targetCache,
          spitterState,
          this.spitterOut
        );

        const baseGirthMult = 1.0 + spitterState.girthLevel * 0.75;
        const girthMult = artOnline
          ? baseGirthMult * ART_ONLINE_MULT
          : baseGirthMult;
        const effectiveGirth = artOnline
          ? spitterState.girthLevel * ART_ONLINE_MULT
          : spitterState.girthLevel;
        const shotAngle = Math.atan2(this.spitterOut.vy, this.spitterOut.vx);
        const shotSpeed = Math.hypot(this.spitterOut.vx, this.spitterOut.vy);

        const spawnSpitterBolt = (
          offsetX: number,
          offsetY: number,
          angleOffset: number = 0,
          tintGold: boolean = false
        ) => {
          const finalAngle = shotAngle + angleOffset;
          const vx = angleOffset === 0 ? this.spitterOut.vx : Math.cos(finalAngle) * shotSpeed;
          const vy = angleOffset === 0 ? this.spitterOut.vy : Math.sin(finalAngle) * shotSpeed;

          const bolt = this.spawner.spawnProjectile(
            this.spitterOut.x + offsetX,
            this.spitterOut.y + offsetY,
            vx,
            vy,
            Faction.FRIENDLY,
            this.spitterOut.life,
            this.spitterOut.damage,
            this.spitterOut.configId,
            undefined,
            { scaleX: 0.36 * girthMult, scaleY: 0.9 * girthMult }
          );

          setProjectileMeta(bolt, {
            pierceRemaining,
            preventSplit,
            girth: effectiveGirth,
          });

          // Tint Overdrive / Piercing bolts for crisp visual feedback
          if (overdriveActive) {
            const model = bolt.getComponent<RenderModel>(ComponentType.RenderModel);
            if (model) {
              if (tintGold) {
                model.r = 1.0;
                model.g = 0.9;
                model.b = 0.25;
              } else {
                model.r = 0.08;
                model.g = 1.0;
                model.b = 1.0;
              }
            }
          } else if (artOverclock) {
            // PIERCING overclock: gold-white bolts (overclock = gold; pink is enemy-bullet only)
            const model = bolt.getComponent<RenderModel>(ComponentType.RenderModel);
            if (model) {
              model.r = 1.0;
              model.g = 0.86;
              model.b = 0.3;
            }
          }
        };

        const perpX = -Math.sin(shotAngle) * TWIN_BARREL_OFFSET;
        const perpY = Math.cos(shotAngle) * TWIN_BARREL_OFFSET;

        if (overdriveActive) {
          // Overdrive Surge: blazing triple-spread salvo (center golden-white + flanking cyan bolts)
          spawnSpitterBolt(0, 0, 0, true);
          spawnSpitterBolt(perpX * 0.75, perpY * 0.75, OVERDRIVE_SPREAD_RAD, false);
          spawnSpitterBolt(-perpX * 0.75, -perpY * 0.75, -OVERDRIVE_SPREAD_RAD, false);
        } else if (videoOverclock || precisionMode) {
          // Precision Lock / VIDEO overclock: Twin-Barrel rapid burst
          const spread = videoOverclock ? 0 : PRECISION_SPREAD_RAD;
          spawnSpitterBolt(perpX, perpY, spread);
          spawnSpitterBolt(-perpX, -perpY, -spread);
        } else {
          spawnSpitterBolt(0, 0, 0);
        }

        // Bright muzzle flash directional sparks at barrel tip (angle + PI so VFXSystem sprays forward)
        this.events.emit(GameEvents.SPAWN_FX, {
          type: overdriveActive ? 'MUZZLE_FLASH_OVERDRIVE' : 'MUZZLE_FLASH',
          x: this.spitterOut.x,
          y: this.spitterOut.y,
          angle: shotAngle + Math.PI,
        });

        this.events.emit(GameEvents.PLAYER_FIRED, {
          x: transform.x,
          y: transform.y,
          angle: shotAngle,
        });
        this.events.emit(GameEvents.PLAY_SOUND, {
          key: 'fx_player_fire',
          x: transform.x,
        });
        this.lastSpitterTime = time;
      }
    }

    // SNIFFER (upgrades + bonus homing salvo during Overdrive)
    const effectiveSnifferCap =
      snifferState.capacityLevel > 0
        ? snifferState.capacityLevel
        : overdriveActive
          ? 2
          : 0;

    if (effectiveSnifferCap > 0 && hasSnifferTarget) {
      let snifferInterval = this.getSnifferInterval(snifferState.rateLevel);
      if (overdriveActive) snifferInterval /= OVERDRIVE_RATE_MULT;

      if (time >= this.lastSnifferTime + snifferInterval) {
        this.snifferStateScratch.capacityLevel = effectiveSnifferCap;
        this.snifferStateScratch.damageLevel = snifferState.damageLevel;
        this.snifferStateScratch.rateLevel = snifferState.rateLevel;

        const reticleRot = pVisual ? -pVisual.rotation : 0;
        const count = calculateSnifferShots(
          this.originCache,
          this.snifferStateScratch,
          reticleRot,
          this.snifferOut
        );

        const speedMult = socialOnline ? SOCIAL_ONLINE_MULT : 1.0;
        const lifeMult = socialOnline ? SOCIAL_ONLINE_MULT : 1.0;

        for (let i = 0; i < count; i++) {
          const s = this.snifferOut[i];
          const b = this.spawner.spawnProjectile(
            s.x,
            s.y,
            s.vx * speedMult,
            s.vy * speedMult,
            Faction.FRIENDLY,
            s.life * lifeMult,
            s.damage,
            s.configId,
            undefined,
            { scaleX: 0.44, scaleY: 0.7 }
          );
          const model = b.getComponent<RenderModel>(ComponentType.RenderModel);
          if (model) {
            if (i % 2 === 0) {
              model.r = 0.0;
              model.g = 0.96;
              model.b = 1.0;
            } else {
              // White-cyan partner bolt (player shots stay in the cyan-white family)
              model.r = 0.78;
              model.g = 1.0;
              model.b = 1.0;
            }
          }
          setProjectileMeta(b, {
            pierceRemaining: overdriveActive ? PIERCE_ADDITIONAL_HITS : 0,
            preventSplit,
            girth: 0,
          });
          b.addComponent(new TargetData(null, 'ENEMY'));
          this.registry.updateCache(b);
        }
        this.lastSnifferTime = time;
      }
    }
  }

  private getSpitterInterval(level: number): number {
    // ~7 bolts/s base (8.5/s with ART online) so auto-fire reads as a continuous stream
    return 0.14 / Math.pow(1.12, level);
  }

  private getSnifferInterval(level: number): number {
    const base = 0.16;
    if (level === 0) return base * 2.5;
    if (level === 1) return base * 1.5;
    if (level === 2) return base;
    return base * 0.75;
  }

  private acquireTarget(
    pPos: TransformData,
    range: number,
    precisionMode: boolean
  ): boolean {
    const rangeSq = range * range;
    let bestScore = Infinity;
    this.targetCache.valid = false;

    // Determine precision aim vector (cursor offset during dash, else cursor movement direction)
    let aimX = this.aimDirX;
    let aimY = this.aimDirY;
    if (precisionMode && this.input) {
      const cursor = this.input.getCursor();
      const cdx = cursor.x - pPos.x;
      const cdy = cursor.y - pPos.y;
      const cDistSq = cdx * cdx + cdy * cdy;
      if (cDistSq > 0.04) {
        const inv = 1 / Math.sqrt(cDistSq);
        aimX = cdx * inv;
        aimY = cdy * inv;
      }
    }

    const evaluateCandidate = (e: Entity | undefined) => {
      if (!e || !e.active || !e.hasTag(Tag.ENEMY) || e.hasTag(Tag.PROJECTILE))
        return;
      const state = e.getComponent<AIStateData>(ComponentType.State);
      if (state && state.current === AI_STATE.SPAWN) return;
      const t = e.getComponent<TransformData>(ComponentType.Transform);
      if (!t) return;

      const dx = t.x - pPos.x;
      const dy = t.y - pPos.y;
      const distSq = dx * dx + dy * dy;
      if (distSq >= rangeSq) return;

      let score: number;
      if (precisionMode && distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        const dot = (dx * aimX + dy * aimY) / dist;
        // Strongly prioritize enemies along the cursor aim vector
        const alignWeight = dot > 0.35 ? 1.25 - 0.9 * dot : 2.2 - dot;
        score = dist * alignWeight;
      } else {
        score = distSq;
      }

      if (score < bestScore) {
        bestScore = score;
        this.targetCache.x = t.x;
        this.targetCache.y = t.y;
        this.targetCache.valid = true;
      }
    };

    // Fast path: spatial grid query
    const count = this.physics.spatialGrid.query(
      pPos.x,
      pPos.y,
      range,
      this.queryBuffer
    );
    for (let i = 0; i < count; i++) {
      evaluateCandidate(this.registry.getEntity(this.queryBuffer[i]));
    }

    // Fallback: direct enemy tag scan ensures enemies across wide arena are never missed
    if (!this.targetCache.valid) {
      for (const e of this.registry.getByTag(Tag.ENEMY)) {
        evaluateCandidate(e);
      }
    }

    // In precision mode, allow manual firing along cursor aim vector even if no enemy is in range
    if (!this.targetCache.valid && precisionMode) {
      this.targetCache.x = pPos.x + aimX * 10;
      this.targetCache.y = pPos.y + aimY * 10;
      this.targetCache.valid = true;
    }

    return this.targetCache.valid;
  }

  private hasAnyEnemyInRange(pPos: TransformData, range: number): boolean {
    const rangeSq = range * range;
    for (const e of this.registry.getByTag(Tag.ENEMY)) {
      if (!e || !e.active || e.hasTag(Tag.PROJECTILE)) continue;
      const state = e.getComponent<AIStateData>(ComponentType.State);
      if (state && state.current === AI_STATE.SPAWN) continue;
      const t = e.getComponent<TransformData>(ComponentType.Transform);
      if (!t) continue;
      const dx = t.x - pPos.x;
      const dy = t.y - pPos.y;
      if (dx * dx + dy * dy < rangeSq) return true;
    }
    return false;
  }

  private getPlayerEntity(): Entity | null {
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

  teardown(): void {
    clearAllProjectileMeta();
    this.lastSpitterTime = -10;
    this.lastSnifferTime = -10;
    this.hasPrevCursor = false;
  }
}
