import { Entity } from '@/engine/ecs/Entity';
import { EnemyLogic, AIContext } from './types';
import { SpawnPhase } from '@/engine/ai/nodes/logic';
import { NodeState } from '@/engine/ai/behavior/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { ProjectileData } from '@/engine/ecs/components/ProjectileData';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { AITimerID } from '@/engine/ai/AITimerID';
import { Tag } from '@/engine/ecs/types';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { BOSS_SPAWN_POS } from '@/engine/config/Scenarios';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { TelegraphBuffer, BeamTelegraph } from '@/engine/graphics/TelegraphBuffer';
import {
  ArenaSafeRect,
  BOSS_BASE_SCALE,
  BOSS_HEADER_MARGIN,
  BOSS_P3_GROW,
  BOSS_P3_GROW_RATE,
  BOSS_RIM_PER_SCALE,
  bossSilhouetteRadius,
  getArenaSafeRect,
} from '@/engine/config/ArenaSafeArea';
import { pointToSegmentDist, segmentIntersectsRect } from './SplicerLogic';

/**
 * OVERLORD_CORE, the finale. Three phases, each adding exactly one idea to the last, so the player
 * can read it on sight:
 *
 *   I    rings of orbs with three gaps you can shoot open      (dodge / shoot)
 *   II   + one laser, aimed at you, that shows its line first  (move off the line)
 *   III  + a slow double spiral, and the laser becomes a pair
 *
 * A phase change clears every orb and gives a breath. Every beam warns for >= 0.6s on the exact
 * line it will fire along; for 'locking' / 'locked' beams `opacity` is the 0..1 countdown.
 */

export const BOSS_PHASE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'PHASE I',
  2: 'PHASE II',
  3: 'PHASE III',
};

const spawnPhase = new SpawnPhase();

const TWO_PI = Math.PI * 2;
const BEAM_LENGTH = 46;
const BEAM_HALF_WIDTH = 0.6;
const BEAM_PLAYER_DAMAGE = 4;
const BEAM_PANEL_DAMAGE = 6;
const LOCKING_SECONDS = 0.7;
const LOCKED_SECONDS = 0.45;
const FIRING_SECONDS = 0.45;
const PHASE_BREAK_SECONDS = 1.4;

const RING_COUNT = 18;
const RING_SPEED: Record<1 | 2 | 3, number> = { 1: 5.2, 2: 5.6, 3: 5.8 };
const RING_INTERVAL: Record<1 | 2 | 3, number> = { 1: 1.9, 2: 2.5, 3: 3.4 };
const LASER_INTERVAL: Record<1 | 2 | 3, number> = { 1: 0, 2: 4.2, 3: 3.6 };
/** Half-angle of the V the phase-III laser pair opens around the ship. */
const PAIR_SPREAD = 0.3;
const SPIRAL_INTERVAL = 0.2;
const SPIRAL_SPEED = 4.6;
const SPIRAL_TURN = 0.23;
const ADD_INTERVAL: Record<1 | 2 | 3, number> = { 1: 7, 2: 8, 3: 9 };
const ADD_CAP = 9;
/** Escorts stay away this long after a phase change, so the new pattern gets a clean read. */
const ADD_PHASE_GRACE = 4;

const BEAM_POOL: BeamTelegraph[] = Array.from({ length: 2 }, () => ({
  x1: 0, y1: 0, x2: 0, y2: 0, width: 0, color: '#FFFFFF', opacity: 0, phase: 'locking' as const,
}));
const SAFE_RECT: ArenaSafeRect = { left: 0, right: 0, top: 0, bottom: 0 };

const angleTo = (t: TransformData, x: number, y: number) => Math.atan2(y - t.y, x - t.x);

const fireOrb = (e: Entity, t: TransformData, ctx: AIContext, rim: number, angle: number, speed: number, solid: boolean) => {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  ctx.spawnProjectile(
    t.x + dx * rim, t.y + dy * rim, dx * speed, dy * speed, 2,
    solid ? WeaponIDs.BOSS_ORB_SOLID : WeaponIDs.BOSS_ORB, e.id as number
  );
};

/** A ring with three three-orb gates (poppable orbs); everything else is solid. */
const fireRing = (e: Entity, t: TransformData, ctx: AIContext, rim: number, offset: number, speed: number) => {
  for (let i = 0; i < RING_COUNT; i++) {
    const solid = i % (RING_COUNT / 3) >= 3;
    fireOrb(e, t, ctx, rim, offset + (i * TWO_PI) / RING_COUNT, speed, solid);
  }
  ctx.playSound('fx_enemy_fire', t.x);
};

const clearOrbs = () => {
  const registry = ServiceLocator.getRegistry();
  const doomed: number[] = [];
  for (const p of registry.getByTag(Tag.PROJECTILE)) {
    const id = p.getComponent<ProjectileData>(ComponentType.Projectile)?.configId;
    if (p.active && (id === WeaponIDs.BOSS_ORB || id === WeaponIDs.BOSS_ORB_SOLID)) doomed.push(p.id as number);
  }
  for (const id of doomed) registry.destroyEntity(id);
};

const beamEnds = (t: TransformData, angle: number, rim: number) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x1 = t.x + c * rim;
  const y1 = t.y + s * rim;
  return { x1, y1, x2: x1 + c * BEAM_LENGTH, y2: y1 + s * BEAM_LENGTH };
};

const drawBeam = (slot: number, t: TransformData, angle: number, rim: number, phase: BeamTelegraph['phase'], progress: number) => {
  const b = BEAM_POOL[slot];
  const ends = beamEnds(t, angle, rim);
  b.x1 = ends.x1;
  b.y1 = ends.y1;
  b.x2 = ends.x2;
  b.y2 = ends.y2;
  b.phase = phase;
  b.width = BEAM_HALF_WIDTH * 2;
  b.color = phase === 'firing' ? '#FF5A1F' : '#FFFFFF';
  b.opacity = phase === 'firing' ? 1 : progress;
  TelegraphBuffer.pushBeam(b);
};

const hurtAlongBeam = (t: TransformData, angle: number, rim: number, ctx: AIContext) => {
  const { x1, y1, x2, y2 } = beamEnds(t, angle, rim);
  const player = ctx.getPlayerPos();
  if (player && pointToSegmentDist(player.x, player.y, x1, y1, x2, y2) <= BEAM_HALF_WIDTH) {
    ctx.damagePlayer(BEAM_PLAYER_DAMAGE);
  }
  for (const panel of ctx.getAllPanelRects()) {
    if (!panel.isDestroyed && segmentIntersectsRect(x1, y1, x2, y2, panel)) {
      ctx.damagePanel(panel.id as PanelId, BEAM_PANEL_DAMAGE, { source: { x: x1, y: y1 } });
    }
  }
};

/** From the moment the line freezes until it has fired, the laser has the floor to itself. */
const laserHasFloor = (ts: Record<string, number>, phase: 1 | 2 | 3) =>
  phase > 1 && (ts.laserT ?? 0) > LASER_INTERVAL[phase] - LOCKED_SECONDS - FIRING_SECONDS;

/** Laser cycle: idle -> locking (tracks the ship) -> locked (frozen) -> firing -> idle. */
const tickLaser = (t: TransformData, ts: Record<string, number>, phase: 1 | 2 | 3, rim: number, ctx: AIContext) => {
  if (phase < 2) return;
  ts.laserT = (ts.laserT ?? 0) + ctx.delta;
  const lockedAt = LOCKING_SECONDS;
  const firesAt = lockedAt + LOCKED_SECONDS;
  const endsAt = firesAt + FIRING_SECONDS;
  const idle = LASER_INTERVAL[phase] - endsAt;
  const time = ts.laserT - idle;
  if (time < 0) {
    ts.laserHit = 0;
    ts.laserSound = 0;
    return;
  }
  if (time < lockedAt) {
    const player = ctx.getPlayerPos();
    ts.laserAim = player ? angleTo(t, player.x, player.y) : -Math.PI / 2;
    if (!ts.laserSound) {
      ts.laserSound = 1;
      ctx.playSound('fx_railgun_charge', t.x);
    }
  }
  const beams = phase === 3 ? 2 : 1;
  for (let i = 0; i < beams; i++) {
    const angle = ts.laserAim + (beams === 2 ? (i === 0 ? -PAIR_SPREAD : PAIR_SPREAD) : 0);
    if (time < lockedAt) drawBeam(i, t, angle, rim, 'locking', time / LOCKING_SECONDS);
    else if (time < firesAt) drawBeam(i, t, angle, rim, 'locked', (time - lockedAt) / LOCKED_SECONDS);
    else {
      drawBeam(i, t, angle, rim, 'firing', 1);
      if (!ts.laserHit) hurtAlongBeam(t, angle, rim, ctx);
    }
  }
  if (time >= firesAt && !ts.laserHit) {
    ts.laserHit = 1;
    ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.25 });
  }
  if (time >= endsAt - 1e-6) ts.laserT = 0;
};

const tickAdds = (state: AIStateData, ctx: AIContext, phase: 1 | 2 | 3) => {
  const left = (state.timers[AITimerID.BOSS_ADD] ?? 4) - ctx.delta;
  if (left > 0) {
    state.timers[AITimerID.BOSS_ADD] = left;
    return;
  }
  state.timers[AITimerID.BOSS_ADD] = ADD_INTERVAL[phase];
  if (ctx.getAllEnemies().length >= ADD_CAP) return;
  getArenaSafeRect(1.5, SAFE_RECT);
  const midY = (SAFE_RECT.top + SAFE_RECT.bottom) / 2;
  for (const x of [SAFE_RECT.left, SAFE_RECT.right]) {
    ctx.spawnEnemyTelegraphed(EnemyTypes.DRILLER, x * 0.55, midY + (Math.random() - 0.5) * 4);
  }
};

export const BossOverlordLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const health = entity.getComponent<HealthData>(ComponentType.Health);
    if (!state || !transform || !motion || !health) return;
    const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);

    if (state.current === AI_STATE.SPAWN) {
      if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;
      state.current = AI_STATE.ACTIVE;
    }
    if (visual) visual.rotation += ctx.delta * 0.35;

    const ts = state.treeState;
    const maxHp = Math.max(1, health.max);
    const invulnerable = (health.invincibilityTime ?? 0) > 0;
    if (invulnerable) health.invincibilityTime = Math.max(0, health.invincibilityTime! - ctx.delta);
    if ((ts.invulnFloorHp ?? 0) > 0) {
      if (health.current < ts.invulnFloorHp) health.current = ts.invulnFloorHp;
      if (!invulnerable) ts.invulnFloorHp = 0;
    }

    // Phase from HP; phases only move forward and never skip II
    const ratio = health.current / maxHp;
    const hpPhase = ratio > 0.65 ? 1 : ratio > 0.3 ? 2 : 3;
    const requested = (state.data.bossPhase ?? 1) as 1 | 2 | 3;
    const applied = ts.appliedBossPhase;
    let phase = Math.max(hpPhase, requested) as 1 | 2 | 3;
    if (applied === 1 && requested === 1 && phase > 2) phase = 2;

    if (applied !== phase) {
      const isBreak = applied !== undefined && applied > 0;
      ts.appliedBossPhase = phase;
      state.data.bossPhase = phase;
      ts.laserT = 0;
      ts.laserHit = 0;
      state.timers[AITimerID.BOSS_ATTACK] = isBreak ? PHASE_BREAK_SECONDS : 0.6;
      state.timers[AITimerID.PULSE] = PHASE_BREAK_SECONDS;
      ctx.emitEvent(GameEvents.BOSS_PHASE_CHANGED, { phase, label: BOSS_PHASE_LABELS[phase], x: transform.x, y: transform.y });
      if (isBreak) {
        state.timers[AITimerID.BOSS_ADD] = Math.max(state.timers[AITimerID.BOSS_ADD] ?? 0, ADD_PHASE_GRACE);
        health.invincibilityTime = PHASE_BREAK_SECONDS * 0.7;
        ts.invulnFloorHp = Math.max(1, Math.ceil(health.current));
        clearOrbs();
        ctx.emitEvent(GameEvents.SHOCKWAVE, { x: transform.x, y: transform.y, radius: 18, color: '#FF3B30', intensity: 1 });
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.6 });
        ctx.playSound('fx_boss_phase', transform.x);
        if (effect) effect.flash = 1;
      }
    }
    GameStream.set('BOSS_PHASE', phase);
    GameStream.set('BOSS_MAX_HP', maxHp);
    GameStream.set('BOSS_HP', Math.max(0, health.current));

    // Slow figure-eight, kept low enough that the whole silhouette clears the header
    const grow = (ts.p3Grow ?? 0) + ((phase >= 3 ? 1 : 0) - (ts.p3Grow ?? 0)) * Math.min(1, ctx.delta * BOSS_P3_GROW_RATE);
    ts.p3Grow = grow;
    const scale = BOSS_BASE_SCALE * (1 + (BOSS_P3_GROW - 1) * grow);
    const rim = scale * BOSS_RIM_PER_SCALE;
    getArenaSafeRect(0, SAFE_RECT);
    const ceiling = Math.max(0, SAFE_RECT.top - BOSS_HEADER_MARGIN - bossSilhouetteRadius(scale));
    ts.clock = (ts.clock ?? 0) + ctx.delta;
    const tx = BOSS_SPAWN_POS.x + Math.sin(ts.clock * 0.32) * 3.2;
    const ty = Math.min(ceiling, BOSS_SPAWN_POS.y + Math.sin(ts.clock * 0.64) * 0.8);
    motion.vx = Math.max(-2.5, Math.min(2.5, (tx - transform.x) * 1.5));
    motion.vy = Math.max(-2.5, Math.min(2.5, (ty - transform.y) * 1.5));

    // Rings
    const ringLeft = (state.timers[AITimerID.BOSS_ATTACK] ?? 1) - ctx.delta;
    if (ringLeft <= 0 && laserHasFloor(ts, phase)) {
      state.timers[AITimerID.BOSS_ATTACK] = 0; // held: goes out the moment the beam is spent
    } else if (ringLeft <= 0) {
      ts.ringOffset = (ts.ringOffset ?? 0) + Math.PI / RING_COUNT + 0.17;
      fireRing(entity, transform, ctx, rim, ts.ringOffset, RING_SPEED[phase]);
      state.timers[AITimerID.BOSS_ATTACK] = RING_INTERVAL[phase];
    } else {
      state.timers[AITimerID.BOSS_ATTACK] = ringLeft;
    }

    // Spiral (phase III)
    if (phase === 3) {
      const spiralLeft = (state.timers[AITimerID.PULSE] ?? 0) - ctx.delta;
      if (spiralLeft <= 0) {
        ts.spiral = (ts.spiral ?? 0) + SPIRAL_TURN;
        fireOrb(entity, transform, ctx, rim, ts.spiral, SPIRAL_SPEED, true);
        fireOrb(entity, transform, ctx, rim, ts.spiral + Math.PI, SPIRAL_SPEED, false);
        state.timers[AITimerID.PULSE] = SPIRAL_INTERVAL;
      } else {
        state.timers[AITimerID.PULSE] = spiralLeft;
      }
    }

    tickLaser(transform, ts, phase, rim, ctx);
    tickAdds(state, ctx, phase);
  },
};
