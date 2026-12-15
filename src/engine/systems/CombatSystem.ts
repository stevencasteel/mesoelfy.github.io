import {
  IGameSystem,
  IEntityRegistry,
  IGameEventService,
  IAudioService,
  IFastEventService,
  IPanelSystem,
} from '@/engine/interfaces';
import { Entity } from '@/engine/ecs/Entity';
import { ColliderData } from '@/engine/ecs/components/ColliderData';
import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';
import { CollisionMatrix } from '@/engine/handlers/combat/CollisionMatrix';
import { CombatContext } from '@/engine/handlers/combat/types';
import {
  clearProjectileMeta,
  clearAllProjectileMeta,
} from '@/engine/handlers/combat/CombatHandlers';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { Tag } from '@/engine/ecs/types';
import { GameEvents } from '@/engine/signals/GameEvents';
import { VFXKey } from '@/engine/config/AssetKeys';
import { getFXCode, getSoundCode, FXCode, SoundCode } from '@/engine/signals/FastEventBus';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { PanelId } from '@/engine/config/PanelConfig';
import { PALETTE } from '@/engine/config/Palette';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { getActiveScenarioModifiers } from '@/engine/config/Scenarios';
import { HealthSystem } from './HealthSystem';

const ENEMY_TYPE_SET = new Set<string>(Object.values(EnemyTypes));

const ELITE_TYPES = new Set<string>([
  EnemyTypes.AEGIS,
  EnemyTypes.MITOSIS,
  EnemyTypes.SPLICER,
  EnemyTypes.LEECH,
]);

const HITSTOP_ELITE_MS = 22;
const HITSTOP_MULTIKILL_MS = 45;
const HITSTOP_BOSS_MS = 180;
const HITSTOP_PLAYER_HIT_MS = 35;
const HITSTOP_AEGIS_EMP_MS = 35;
const MULTIKILL_WINDOW_MS = 150;
const MULTIKILL_THRESHOLD = 3;

const AEGIS_EMP_BASE_RADIUS = 3.8;
const AEGIS_EMP_SHOCK_DAMAGE = 2;
const AEGIS_EMP_STUN_SECONDS = 1.0;

/**
 * HULL REPULSE: every hit that lands on the living ship releases a short-range pulse that throws
 * nearby hostiles off and stuns them, and vaporises enemy bullets hugging the hull. Without it,
 * chasers park around a ship that stops moving and cash in the instant its i-frames end (a hit
 * every ~1.1s). The Overlord is immune.
 */
const REPULSE_RADIUS = 4.6;
const REPULSE_SPEED = 26.0;
const REPULSE_STUN_SECONDS = 1.1;
const REPULSE_BULLET_CLEAR_RADIUS = 2.6;
const REPULSE_COLOR = '#00F0FF';
const MAX_REPULSE_CLEARS = 64;

const MITOSIS_SHARD_COUNT = 3;
const MITOSIS_SHARD_OFFSET = 0.65;
const MITOSIS_SHARD_BURST_SPEED = 6.5;

const toHexChannel = (c: number) =>
  Math.floor(Math.max(0, Math.min(1, c)) * 255)
    .toString(16)
    .padStart(2, '0');

export class CombatSystem implements IGameSystem {
  private combatContext: CombatContext;
  private killTimestamps: number[] = [];
  private repulseDoomed = new Int32Array(MAX_REPULSE_CLEARS);
  private unsubs: (() => void)[] = [];

  constructor(
    private registry: IEntityRegistry,
    private events: IGameEventService,
    private fastBus: IFastEventService,
    private audio: IAudioService
  ) {
    this.combatContext = {
      damagePlayer: (amount) => {
        if (this.isPlayerInvulnerable()) return;
        this.events.emit(GameEvents.PLAYER_HIT, { damage: amount });
        this.fastBus.hitStop(HITSTOP_PLAYER_HIT_MS);
      },
      damagePanel: (id, amount, options) => {
        // Route through the panel system so debug panel-god-mode applies to contact hits too
        const panelSys = this.getPanelSystem();
        if (panelSys) panelSys.damagePanel(id, amount, options);
        else this.events.emit(GameEvents.CMD_DAMAGE_PANEL, { id, amount, options });
      },
      destroyEntity: (entity, fx, angle) => this.destroyEntity(entity, fx, angle),
      spawnFX: (type, x, y) => {
        const code = getFXCode(type);
        if (code !== FXCode.NONE) this.fastBus.spawnFX(code, x, y, 0);
        else
          this.events.emit(GameEvents.SPAWN_FX, {
            type: type as VFXKey,
            x,
            y,
            angle: 0,
          });
      },
      spawnImpact: (x, y, r, g, b, angle) => {
        const hexColor = `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`;
        this.events.emit(GameEvents.SPAWN_IMPACT, { x, y, hexColor, angle });
      },
      playAudio: (key) => {
        const code = getSoundCode(key);
        if (code !== SoundCode.NONE) this.fastBus.playSound(code, 0);
        else this.events.emit(GameEvents.PLAY_SOUND, { key });
      },
      playSpatialAudio: (key, x) => {
        const code = getSoundCode(key);
        if (code !== SoundCode.NONE) this.fastBus.playSound(code, x);
        else this.events.emit(GameEvents.PLAY_SOUND, { key, x });
      },
      addTrauma: (amount) => this.fastBus.camShake(amount),
      flashEntity: (id) => this.fastBus.flashEntity(id),
    };

    // HealthSystem subscribed first, so the hit is already applied when this runs: fresh i-frames
    // on a living ship == a real hit landed (chip damage and god mode grant none => no pulse)
    this.unsubs.push(
      this.events.subscribe(GameEvents.PLAYER_HIT, (p) => {
        if (p.damage >= 1 && HealthSystem.isPlayerAlive() && HealthSystem.getThreatMercy() > 0) {
          this.hullRepulse();
        }
      })
    );
  }

  private hullRepulse(): void {
    if (!HealthSystem.isPlayerAlive()) return;
    let px = 0;
    let py = 0;
    let found = false;
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      if (p.getComponent<IdentityData>(ComponentType.Identity)?.variant !== 'PLAYER') continue;
      const t = p.getComponent<TransformData>(ComponentType.Transform);
      if (!t) continue;
      px = t.x;
      py = t.y;
      found = true;
      break;
    }
    if (!found) return;

    const radiusSq = REPULSE_RADIUS * REPULSE_RADIUS;
    const clearSq = REPULSE_BULLET_CLEAR_RADIUS * REPULSE_BULLET_CLEAR_RADIUS;
    let doomed = 0;

    for (const e of this.registry.getByTag(Tag.ENEMY)) {
      if (!e.active) continue;
      const t = e.getComponent<TransformData>(ComponentType.Transform);
      if (!t) continue;
      let dx = t.x - px;
      let dy = t.y - py;
      const distSq = dx * dx + dy * dy;

      if (e.hasTag(Tag.PROJECTILE)) {
        if (distSq <= clearSq && doomed < MAX_REPULSE_CLEARS) this.repulseDoomed[doomed++] = e.id as number;
        continue;
      }
      if (distSq > radiusSq) continue;
      if (e.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD) continue;

      let dist = Math.sqrt(distSq);
      if (dist < 0.001) {
        dx = 0;
        dy = 1;
        dist = 1;
      }
      const motion = e.getComponent<MotionData>(ComponentType.Motion);
      if (motion) {
        motion.vx = (dx / dist) * REPULSE_SPEED;
        motion.vy = (dy / dist) * REPULSE_SPEED;
      }
      const ai = e.getComponent<AIStateData>(ComponentType.State);
      if (ai) ai.data.stunTimer = Math.max(ai.data.stunTimer ?? 0, REPULSE_STUN_SECONDS);
      this.fastBus.flashEntity(e.id as number);
    }

    for (let i = 0; i < doomed; i++) {
      const bullet = this.registry.getEntity(this.repulseDoomed[i]);
      if (bullet && bullet.active) this.destroyEntity(bullet, 'IMPACT_WHITE');
    }

    this.events.emit(GameEvents.SHOCKWAVE, {
      x: px,
      y: py,
      radius: REPULSE_RADIUS,
      color: REPULSE_COLOR,
      intensity: 0.7,
    });
  }

  update(_delta: number, _time: number): void {}

  private panelSystem: IPanelSystem | null = null;
  private getPanelSystem(): IPanelSystem | null {
    if (!this.panelSystem) {
      try {
        this.panelSystem = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
      } catch {
        return null;
      }
    }
    return this.panelSystem;
  }

  public resolveCollision(e1: Entity, e2: Entity) {
    const col1 = e1.getComponent<ColliderData>(ComponentType.Collider);
    const col2 = e2.getComponent<ColliderData>(ComponentType.Collider);
    if (!col1 || !col2) return;

    const handler = CollisionMatrix.getHandler(col1.layer, col2.layer);
    if (!handler) return;

    let a = e1,
      b = e2;
    if (col1.layer > col2.layer) {
      a = e2;
      b = e1;
    }

    handler(a, b, this.combatContext);
  }

  private isPlayerInvulnerable(): boolean {
    // Post-hit i-frames (HealthSystem) + dash i-frames (PlayerMovementSystem)
    return HealthSystem.isPlayerShielded();
  }

  private destroyEntity(entity: Entity, fx?: string, impactAngle?: number) {
    if (!entity.active) return;

    const entityId = entity.id as number;
    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
    const aiState = entity.getComponent<AIStateData>(ComponentType.State);

    const hasPos = Boolean(transform);
    const posX = transform?.x ?? 0;
    const posY = transform?.y ?? 0;
    const variant = identity?.variant;
    const preventSplit = Boolean(aiState?.data.preventSplit);
    const hijackedPanelId = aiState?.data.hijackedPanelId as PanelId | undefined;

    clearProjectileMeta(entityId);
    this.registry.destroyEntity(entity.id);

    const isEnemy =
      Boolean(variant) &&
      ENEMY_TYPE_SET.has(variant!) &&
      variant !== EnemyTypes.DAEMON;

    if (isEnemy && hasPos && variant) {
      this.events.emit(GameEvents.ENEMY_DESTROYED, {
        id: entityId,
        x: posX,
        y: posY,
        type: variant,
        preventSplit,
      });

      this.applyKillHitstop(variant);
    }

    // Specialized Enemy Death Hooks
    if (variant === EnemyTypes.AEGIS && hasPos) {
      this.triggerAegisEmpShatter(posX, posY);
    } else if (variant === EnemyTypes.MITOSIS && hasPos && !preventSplit) {
      this.spawnMitosisShards(posX, posY, impactAngle ?? 0);
    } else if (variant === EnemyTypes.LEECH) {
      this.purgeLeechHijack(entityId, hijackedPanelId);
    }

    if (hasPos) {
      let finalFX = fx;
      const angleToUse = impactAngle || 0;

      if (variant) {
        const def = ENEMIES[variant as EnemyType];
        if (def) {
          // If it's a defined enemy, ALWAYS use its death effect over the generic fallback
          finalFX =
            impactAngle !== undefined && def.deathFXDir
              ? def.deathFXDir
              : def.deathFX || fx;
        }
      }

      if (finalFX) {
        const code = getFXCode(finalFX);
        if (code !== FXCode.NONE)
          this.fastBus.spawnFX(code, posX, posY, angleToUse);
        else
          this.events.emit(GameEvents.SPAWN_FX, {
            type: finalFX as VFXKey,
            x: posX,
            y: posY,
            angle: angleToUse,
          });
      }
    }
  }

  private applyKillHitstop(variant: string): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.killTimestamps.push(now);

    const cutoff = now - MULTIKILL_WINDOW_MS;
    let writeIdx = 0;
    for (let i = 0; i < this.killTimestamps.length; i++) {
      if (this.killTimestamps[i] >= cutoff) {
        this.killTimestamps[writeIdx++] = this.killTimestamps[i];
      }
    }
    this.killTimestamps.length = writeIdx;

    let hitstopMs = 0;
    if (variant === EnemyTypes.BOSS_OVERLORD) {
      hitstopMs = HITSTOP_BOSS_MS;
    } else {
      if (ELITE_TYPES.has(variant)) {
        hitstopMs = Math.max(hitstopMs, HITSTOP_ELITE_MS);
      }
      if (this.killTimestamps.length >= MULTIKILL_THRESHOLD) {
        hitstopMs = Math.max(hitstopMs, HITSTOP_MULTIKILL_MS);
        this.killTimestamps.length = 0;
      }
    }

    if (hitstopMs > 0) {
      this.fastBus.hitStop(hitstopMs);
    }
  }

  private triggerAegisEmpShatter(originX: number, originY: number): void {
    const empRadius =
      AEGIS_EMP_BASE_RADIUS * getActiveScenarioModifiers().empRadiusMult;
    const empRadiusSq = empRadius * empRadius;

    // Snapshot enemies before applying damage to avoid mutating active set mid-loop
    const candidates = Array.from(this.registry.getByTag(Tag.ENEMY));

    for (const other of candidates) {
      if (!other.active || other.hasTag(Tag.PROJECTILE)) continue;
      const ot = other.getComponent<TransformData>(ComponentType.Transform);
      if (!ot) continue;

      const dx = ot.x - originX;
      const dy = ot.y - originY;
      if (dx * dx + dy * dy > empRadiusSq) continue;

      const otherAI = other.getComponent<AIStateData>(ComponentType.State);
      const otherIsBoss =
        other.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD;
      // The Overlord shrugs off EMP stuns (a stunned boss would freeze its phase logic)
      if (otherAI && !otherIsBoss) {
        otherAI.data.shieldHP = 0;
        otherAI.stunTimer = Math.max(otherAI.stunTimer, AEGIS_EMP_STUN_SECONDS);
        otherAI.data.stunTimer = Math.max(
          otherAI.data.stunTimer ?? 0,
          AEGIS_EMP_STUN_SECONDS
        );
        otherAI.data.preventSplit = true;
      }

      const otherHp = other.getComponent<HealthData>(ComponentType.Health);
      if (otherHp) {
        otherHp.current = Math.max(0, otherHp.current - AEGIS_EMP_SHOCK_DAMAGE);
        if (otherHp.current > 0) {
          this.fastBus.flashEntity(other.id as number);
        } else {
          this.destroyEntity(other, undefined, Math.atan2(dy, dx));
        }
      }
    }

    this.fastBus.hitStop(HITSTOP_AEGIS_EMP_MS);
    this.fastBus.spawnFX(FXCode.EMP_SHATTER, originX, originY, 0);
    this.fastBus.camShake(0.35);

    this.events.emit(GameEvents.AEGIS_EMP_SHATTER, {
      x: originX,
      y: originY,
      radius: empRadius,
    });
    this.events.emit(GameEvents.SHOCKWAVE, {
      x: originX,
      y: originY,
      radius: empRadius,
      color: PALETTE.COBALT.PRIMARY,
      intensity: 0.9,
    });
  }

  private spawnMitosisShards(
    originX: number,
    originY: number,
    baseAngle: number
  ): void {
    let spawner;
    try {
      spawner = ServiceLocator.getSpawner();
    } catch {
      return;
    }

    const step = (Math.PI * 2) / MITOSIS_SHARD_COUNT;
    for (let i = 0; i < MITOSIS_SHARD_COUNT; i++) {
      const angle = baseAngle + i * step;
      const sx = originX + Math.cos(angle) * MITOSIS_SHARD_OFFSET;
      const sy = originY + Math.sin(angle) * MITOSIS_SHARD_OFFSET;
      const shard = spawner.spawnEnemy(EnemyTypes.MITOSIS_SHARD, sx, sy);
      const motion = shard.getComponent<MotionData>(ComponentType.Motion);
      if (motion) {
        motion.vx = Math.cos(angle) * MITOSIS_SHARD_BURST_SPEED;
        motion.vy = Math.sin(angle) * MITOSIS_SHARD_BURST_SPEED;
      }
    }
  }

  private purgeLeechHijack(entityId: number, hijackedPanelId?: PanelId): void {
    const purged = new Set<PanelId>();

    if (hijackedPanelId) {
      const key = `PANEL_HIJACKED_${hijackedPanelId.toUpperCase()}` as StreamKey;
      GameStream.set(key, 0);
      this.events.emit(GameEvents.PANEL_PURGED, { id: hijackedPanelId });
      purged.add(hijackedPanelId);
    }

    for (const panelId of Object.values(PanelId)) {
      if (purged.has(panelId)) continue;
      const key = `PANEL_HIJACKED_${panelId.toUpperCase()}` as StreamKey;
      if (GameStream.get(key) === entityId) {
        GameStream.set(key, 0);
        this.events.emit(GameEvents.PANEL_PURGED, { id: panelId });
      }
    }
  }

  teardown(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.killTimestamps.length = 0;
    clearAllProjectileMeta();
  }
}
