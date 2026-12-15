import { Entity } from '@/engine/ecs/Entity';
import { CombatContext } from './types';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { CombatData } from '@/engine/ecs/components/CombatData';
import { RenderModel } from '@/engine/ecs/components/RenderModel';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { EnemyTypes, EnemyType, WeaponIDs } from '@/engine/config/Identifiers';
import { ProjectileData } from '@/engine/ecs/components/ProjectileData';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { VFXKey } from '@/engine/config/AssetKeys';
import { PanelId } from '@/engine/config/PanelConfig';
import { Tag } from '@/engine/ecs/types';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { HealthSystem } from '@/engine/systems/HealthSystem';
import { ProgressionSystem } from '@/engine/systems/ProgressionSystem';

export interface ProjectileCombatMeta {
  entity: Entity;
  pierceRemaining: number;
  wasPiercing: boolean;
  preventSplit: boolean;
  girth: number;
  hitEnemyIds: Set<number>;
}

const projectileMetaMap = new Map<number, ProjectileCombatMeta>();

export function setProjectileMeta(
  bullet: Entity,
  opts: { pierceRemaining?: number; preventSplit?: boolean; girth?: number }
): void {
  const pierce = Math.max(0, opts.pierceRemaining ?? 0);
  projectileMetaMap.set(bullet.id as number, {
    entity: bullet,
    pierceRemaining: pierce,
    wasPiercing: pierce > 0,
    preventSplit: Boolean(opts.preventSplit),
    girth: opts.girth ?? 0,
    hitEnemyIds: new Set<number>(),
  });
}

export function getProjectileMeta(bullet: Entity): ProjectileCombatMeta | undefined {
  const meta = projectileMetaMap.get(bullet.id as number);
  if (!meta) return undefined;
  if (meta.entity !== bullet || !bullet.active) {
    projectileMetaMap.delete(bullet.id as number);
    return undefined;
  }
  return meta;
}

export function clearProjectileMeta(entityId: number): void {
  projectileMetaMap.delete(entityId);
}

export function clearAllProjectileMeta(): void {
  projectileMetaMap.clear();
}

export function pruneInactiveProjectileMeta(): void {
  if (projectileMetaMap.size === 0) return;
  for (const [id, meta] of projectileMetaMap) {
    if (!meta.entity.active || !meta.entity.hasTag(Tag.PROJECTILE)) {
      projectileMetaMap.delete(id);
    }
  }
}

const LEECH_POINT_BLANK_RADIUS_SQ = 4.5 * 4.5;
const BOSS_STUN_MASS_THRESHOLD = 10.0;
/** The Overlord rams for this much and is never destroyed by contact. */
const BOSS_CONTACT_DAMAGE = 4;
/** Armor: caps any single hit on the Overlord (daemon orbs, purge/nova shots) so it can't be melted. */
const BOSS_MAX_DAMAGE_PER_HIT = 4;
/** Hostiles touching the i-frame shield are shoved off (no more queueing on the hull)... */
const SHIELD_REPEL_SPEED = 16.0;
const SHIELD_REPEL_STUN = 0.3;
/** ...and suicide fodder detonates on it harmlessly. */
const SHIELD_DETONATES = new Set<string>([EnemyTypes.KAMIKAZE, EnemyTypes.MITOSIS_SHARD]);

const isBoss = (e: Entity): boolean =>
  e.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD;

const getHp = (e: Entity) => e.getComponent<HealthData>(ComponentType.Health);
const getId = (e: Entity) => e.getComponent<IdentityData>(ComponentType.Identity);
const getPos = (e: Entity) => e.getComponent<TransformData>(ComponentType.Transform);
const getCombat = (e: Entity) => e.getComponent<CombatData>(ComponentType.Combat);
const getModel = (e: Entity) => e.getComponent<RenderModel>(ComponentType.RenderModel);
const getEffect = (e: Entity) => e.getComponent<RenderEffect>(ComponentType.RenderEffect);
const getMotion = (e: Entity) => e.getComponent<MotionData>(ComponentType.Motion);
const getAI = (e: Entity) => e.getComponent<AIStateData>(ComponentType.State);

// Post-hit i-frames + dash i-frames. The player entity itself is passed for API symmetry only.
const isPlayerInvulnerable = (_player: Entity): boolean => HealthSystem.isPlayerShielded();

const getPlayerPosition = (): TransformData | undefined => {
  try {
    const registry = ServiceLocator.getRegistry();
    for (const p of registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = getId(p);
      if (id?.variant === 'PLAYER') {
        return getPos(p);
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
};

const resolveImpactVisuals = (
  source: Entity,
  x: number,
  y: number,
  angle: number,
  ctx: CombatContext,
  overrideFX?: string
) => {
  if (overrideFX) {
    ctx.spawnFX(overrideFX as VFXKey, x, y);
    return;
  }

  const model = getModel(source);
  if (model) {
    const maxC = Math.max(model.r, model.g, model.b, 0.01);
    ctx.spawnImpact(x, y, model.r / maxC, model.g / maxC, model.b / maxC, angle);
  } else {
    ctx.spawnFX('IMPACT_WHITE', x, y);
  }
};

const applyKnockback = (
  entity: Entity,
  sourcePos: TransformData | undefined,
  force: number,
  mass: number
) => {
  const motion = getMotion(entity);
  const pos = getPos(entity);
  const ai = getAI(entity);
  const effect = getEffect(entity);
  if (motion && pos && sourcePos) {
    const dx = pos.x - sourcePos.x;
    const dy = pos.y - sourcePos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 0.001) {
      motion.vx += (dx / dist) * force;
      motion.vy += (dy / dist) * force;
      if (ai && mass < BOSS_STUN_MASS_THRESHOLD) {
        ai.stunTimer = Math.max(ai.stunTimer, 0.15);
      }
      if (effect) effect.shudder = 1.0;
    }
  }
};

export const handlePlayerCrash = (player: Entity, enemy: Entity, ctx: CombatContext) => {
  const pId = getId(player);
  if (pId?.variant === EnemyTypes.DAEMON) {
    resolveDaemonCollision(player, enemy, ctx);
    return;
  }

  // SIGNAL_LOST: a dead ship is a ghost cursor — enemies pass straight through it
  if (!HealthSystem.isPlayerAlive()) return;

  const pos = getPos(enemy);
  const pPos = getPos(player);

  if (isPlayerInvulnerable(player)) {
    // i-frames are a shield, not a ghost: contacts can't pile up on the hull and cash in the
    // instant the window closes (that used to land a hit every ~1.05s on a parked ship)
    if (!isBoss(enemy)) deflectOffShield(enemy, pos, pPos, ctx);
    return;
  }

  // The Overlord rams the player but is never destroyed (or "defeated") by body contact
  if (isBoss(enemy)) {
    ctx.damagePlayer(BOSS_CONTACT_DAMAGE);
    ctx.addTrauma(0.5);
    ctx.playSpatialAudio('fx_impact_heavy', pos ? pos.x : 0);
    return;
  }

  const combat = getCombat(enemy);
  const damage = combat ? combat.damage : 1;
  let sprayAngle = 0;
  if (pos && pPos) sprayAngle = Math.atan2(pos.y - pPos.y, pos.x - pPos.x) + Math.PI;
  ctx.damagePlayer(damage);
  ctx.addTrauma(damage >= 3 ? 0.5 : 0.3);

  // By passing undefined for FX, CombatSystem will resolve the enemy's specific deathFX
  ctx.destroyEntity(enemy, undefined, sprayAngle);
  ctx.playSpatialAudio(damage >= 3 ? 'fx_impact_heavy' : 'fx_impact_light', pos ? pos.x : 0);
};

function deflectOffShield(
  enemy: Entity,
  pos: TransformData | undefined,
  pPos: TransformData | undefined,
  ctx: CombatContext
) {
  const variant = getId(enemy)?.variant;
  if (variant && SHIELD_DETONATES.has(variant)) {
    const angle = pos && pPos ? Math.atan2(pos.y - pPos.y, pos.x - pPos.x) : 0;
    ctx.destroyEntity(enemy, undefined, angle);
    ctx.playSpatialAudio('fx_impact_light', pos ? pos.x : 0);
    return;
  }

  const ai = getAI(enemy);
  if (ai && (ai.data.stunTimer ?? 0) > 0) return; // already bouncing off
  const motion = getMotion(enemy);
  if (!motion || !pos || !pPos) return;
  let dx = pos.x - pPos.x;
  let dy = pos.y - pPos.y;
  let dist = Math.sqrt(dx * dx + dy * dy);
  if (dist < 0.001) {
    dx = 0;
    dy = 1;
    dist = 1;
  }
  motion.vx = (dx / dist) * SHIELD_REPEL_SPEED;
  motion.vy = (dy / dist) * SHIELD_REPEL_SPEED;
  // Hard stun (BehaviorSystem): AI paused, velocity damped, the unit tumbles away
  if (ai) ai.data.stunTimer = SHIELD_REPEL_STUN;
  const effect = getEffect(enemy);
  if (effect) effect.shudder = 1.0;
}

export const handlePlayerHit = (player: Entity, bullet: Entity, ctx: CombatContext) => {
  const pId = getId(player);
  if (pId?.variant === EnemyTypes.DAEMON) {
    resolveDaemonCollision(player, bullet, ctx, 1);
    return;
  }
  if (isPlayerInvulnerable(player)) return;

  const combat = getCombat(bullet);
  const pos = getPos(bullet);
  const damage = combat ? combat.damage : 1;
  ctx.damagePlayer(damage);
  ctx.addTrauma(0.1);
  ctx.destroyEntity(bullet, 'IMPACT_RED');
  ctx.playSpatialAudio('fx_impact_heavy', pos ? pos.x : 0);
};

export const handleEnemyHit = (enemy: Entity, bullet: Entity, ctx: CombatContext) => {
  const meta = getProjectileMeta(bullet);
  const enemyEntityId = enemy.id as number;

  // Prevent piercing shots from striking the same enemy multiple frames in a row
  if (meta) {
    if (meta.hitEnemyIds.has(enemyEntityId)) return;
    meta.hitEnemyIds.add(enemyEntityId);
  }

  const enemyId = getId(enemy);
  const enemyDef = enemyId ? ENEMIES[enemyId.variant as EnemyType] : undefined;
  const mass = enemyDef?.physics?.mass ?? 1.0;
  const girth = meta?.girth ?? 0;

  // Mass-scaled knockback: (3.8 + girth * 0.5) / Math.max(0.5, mass)
  const bPos = getPos(bullet);
  const knockbackForce = (3.8 + girth * 0.5) / Math.max(0.5, mass);
  if (isBoss(enemy)) {
    // The Overlord is a monumental citadel: hits make it shudder but never shove it (sustained fire
    // from below used to push it up into the HUD header band)
    const fx = getEffect(enemy);
    if (fx) fx.shudder = 1.0;
  } else {
    applyKnockback(enemy, bPos, knockbackForce, mass);
  }

  const hpEnemy = getHp(enemy);
  const hpBullet = getHp(bullet);
  const cEnemy = getCombat(enemy);
  const cBullet = getCombat(bullet);
  const aiEnemy = getAI(enemy);
  const ePos = getPos(enemy);

  let dmgToEnemy = cBullet ? cBullet.damage : 1;
  const dmgToBullet = cEnemy ? cEnemy.damage : 1;

  // Overdrive / EMP preventSplit flag on enemy blackboard
  if (meta?.preventSplit && aiEnemy) {
    aiEnemy.data.preventSplit = true;
  }

  // Leech 2.0x point-blank damage within 4.5u of player
  if (enemyId?.variant === EnemyTypes.LEECH && ePos) {
    const pPos = getPlayerPosition();
    if (pPos) {
      const dx = ePos.x - pPos.x;
      const dy = ePos.y - pPos.y;
      if (dx * dx + dy * dy <= LEECH_POINT_BLANK_RADIUS_SQ) {
        dmgToEnemy *= 2.0;
      }
    }
  }

  // Overlord armor: no single hit can chunk the boss (keeps phases readable & long enough)
  if (enemyId?.variant === EnemyTypes.BOSS_OVERLORD) {
    dmgToEnemy = Math.min(dmgToEnemy, BOSS_MAX_DAMAGE_PER_HIT);
  }

  // Aegis shield DR: shieldHP > 0 halves damage & decrements shieldHP
  let shieldAbsorbed = false;
  if (aiEnemy && (aiEnemy.data.shieldHP ?? 0) > 0) {
    dmgToEnemy *= 0.5;
    aiEnemy.data.shieldHP = Math.max(0, (aiEnemy.data.shieldHP ?? 0) - 1);
    shieldAbsorbed = true;
  }

  if (hpEnemy) {
    const before = hpEnemy.current;
    hpEnemy.current = Math.max(0, hpEnemy.current - dmgToEnemy);
    if (hpEnemy.current > 0) ctx.flashEntity(enemyEntityId);
    // Climax reward: every HP chipped off the Overlord pays score and feeds the combo
    // (not while its phase-transition shield is up - that damage is refunded by the boss logic)
    if (enemyId?.variant === EnemyTypes.BOSS_OVERLORD && (hpEnemy.invincibilityTime ?? 0) <= 0) {
      ProgressionSystem.onBossDamaged(before - hpEnemy.current);
    }
  }

  const sprayAngle = bPos ? bPos.rotation + Math.PI : 0;
  if (ePos) {
    const angle = bPos ? Math.atan2(bPos.y - ePos.y, bPos.x - ePos.x) : 0;
    resolveImpactVisuals(
      bullet,
      ePos.x,
      ePos.y,
      angle,
      ctx,
      shieldAbsorbed ? 'CLASH_YELLOW' : undefined
    );
  }

  let soundKey = '';

  if (hpEnemy && hpEnemy.current <= 0) {
    ctx.destroyEntity(enemy, undefined, sprayAngle);
    soundKey = 'fx_impact_light';
  }

  // Piercing survival vs standard bullet destruction
  if (meta && meta.pierceRemaining > 0) {
    meta.pierceRemaining -= 1;
  } else if (meta && meta.wasPiercing) {
    ctx.destroyEntity(bullet, 'IMPACT_WHITE', sprayAngle);
    if (!soundKey) soundKey = 'fx_impact_light';
  } else {
    if (hpBullet) {
      hpBullet.current = Math.max(0, hpBullet.current - dmgToBullet);
      if (hpBullet.current > 0) ctx.flashEntity(bullet.id as number);
      if (hpBullet.current <= 0) {
        ctx.destroyEntity(bullet, 'IMPACT_WHITE', sprayAngle);
        if (!soundKey) soundKey = 'fx_impact_light';
      }
    }
  }

  if (soundKey) ctx.playSpatialAudio(soundKey, ePos ? ePos.x : 0);
};

const getConfigId = (e: Entity): string | undefined =>
  e.getComponent<ProjectileData>(ComponentType.Projectile)?.configId;

/**
 * A player shot pops a DESTRUCTIBLE Overlord orb (BOSS_ORB) in one hit: the orb bursts in its own
 * hue (+ white pop sparks) and the shot is spent, unless it is a piercing round, which punches on.
 */
const popDestructibleOrb = (orb: Entity, shot: Entity, ctx: CombatContext) => {
  if (!orb.active || !shot.active) return;
  const pos = getPos(orb);
  const sPos = getPos(shot);
  const x = pos ? pos.x : 0;
  if (pos) {
    const angle = sPos ? Math.atan2(pos.y - sPos.y, pos.x - sPos.x) : 0;
    resolveImpactVisuals(orb, pos.x, pos.y, angle, ctx);
  }
  ctx.destroyEntity(orb, 'IMPACT_WHITE');

  const meta = getProjectileMeta(shot);
  if (meta && meta.pierceRemaining > 0) {
    meta.pierceRemaining -= 1;
  } else {
    ctx.destroyEntity(shot, undefined);
  }
  ctx.playSpatialAudio('fx_impact_light', x);
};

/**
 * NieR split for the Overlord's bullets:
 *  - BOSS_ORB_SOLID (indestructible): player fire passes straight through - dodge it;
 *  - BOSS_ORB (destructible): any player shot pops it (see popDestructibleOrb).
 * Other hostile shots trade mass with player fire as before.
 */
export const handleBulletClash = (bulletA: Entity, bulletB: Entity, ctx: CombatContext) => {
  const idA = getConfigId(bulletA);
  const idB = getConfigId(bulletB);
  if (idA === WeaponIDs.BOSS_ORB_SOLID || idB === WeaponIDs.BOSS_ORB_SOLID) return;
  if (idA === WeaponIDs.BOSS_ORB) {
    if (idB !== WeaponIDs.BOSS_ORB) popDestructibleOrb(bulletA, bulletB, ctx);
    return;
  }
  if (idB === WeaponIDs.BOSS_ORB) {
    popDestructibleOrb(bulletB, bulletA, ctx);
    return;
  }
  handleMassExchange(bulletA, bulletB, ctx, 'CLASH_YELLOW');
};

export const handleEnemyPanelHit = (enemy: Entity, panel: Entity, ctx: CombatContext) => {
  const id = getId(enemy);
  const pId = getId(panel);
  if (id?.variant === EnemyTypes.KAMIKAZE && pId) {
    const combat = getCombat(enemy);
    const dmg = combat ? combat.damage : 1;
    const pos = getPos(enemy);
    ctx.damagePanel(pId.variant as PanelId, dmg * 5, {
      source: pos ? { x: pos.x, y: pos.y } : undefined,
    });
    ctx.destroyEntity(enemy, undefined);
    ctx.playSpatialAudio('fx_impact_heavy', pos ? pos.x : 0);
    ctx.addTrauma(0.3);
  }
};

function resolveDaemonCollision(
  daemon: Entity,
  attacker: Entity,
  ctx: CombatContext,
  fixedDamage?: number
) {
  const state = daemon.getComponent<AIStateData>(ComponentType.State);
  if (!state) return;
  // Daemons orbit through the Overlord harmlessly; only real damage can defeat it
  if (isBoss(attacker)) return;
  const pos = getPos(attacker);
  const incomingDamage = fixedDamage || getCombat(attacker)?.damage || 1;
  const shield = state.data.shieldHP || 0;
  if (state.current === 'CHARGING' || state.current === 'READY') {
    if (shield > 0) {
      state.data.shieldHP = Math.max(0, shield - incomingDamage);
      state.data.wasHit = true;
      const isEnemy = attacker.hasTag(Tag.ENEMY);
      ctx.destroyEntity(attacker, isEnemy ? 'CLASH_YELLOW' : 'IMPACT_WHITE');
      ctx.playSpatialAudio('fx_impact_light', pos ? pos.x : 0);
      return;
    }
  }
  const isEnemy = attacker.hasTag(Tag.ENEMY);
  ctx.destroyEntity(attacker, isEnemy ? 'EXPLOSION_RED' : 'IMPACT_RED');
  ctx.playSpatialAudio('fx_impact_light', pos ? pos.x : 0);
}

function handleMassExchange(
  a: Entity,
  b: Entity,
  ctx: CombatContext,
  forceFX?: string,
  sprayAngle?: number
) {
  const hpA = getHp(a);
  const hpB = getHp(b);
  const cA = getCombat(a);
  const cB = getCombat(b);
  const dmgA = cA ? cA.damage : 1;
  const dmgB = cB ? cB.damage : 1;

  if (hpA) {
    hpA.current = Math.max(0, hpA.current - dmgB);
    if (hpA.current > 0) ctx.flashEntity(a.id as number);
  }
  if (hpB) {
    hpB.current = Math.max(0, hpB.current - dmgA);
    if (hpB.current > 0) ctx.flashEntity(b.id as number);
  }

  const posA = getPos(a);
  const posB = getPos(b);
  if (posA) {
    const angle = posB ? Math.atan2(posB.y - posA.y, posB.x - posA.x) : 0;
    resolveImpactVisuals(b, posA.x, posA.y, angle, ctx, forceFX);
  }

  let soundKey = '';

  if (hpA && hpA.current <= 0) {
    const fxA = a.hasTag(Tag.PROJECTILE) ? 'IMPACT_WHITE' : undefined;
    ctx.destroyEntity(a, fxA, sprayAngle);
    soundKey = 'fx_impact_light';
  }

  if (hpB && hpB.current <= 0) {
    const fxB = b.hasTag(Tag.PROJECTILE) ? 'IMPACT_WHITE' : undefined;
    ctx.destroyEntity(b, fxB, sprayAngle);
    soundKey = 'fx_impact_light';
  }

  if (soundKey) ctx.playSpatialAudio(soundKey, posA ? posA.x : 0);
}
