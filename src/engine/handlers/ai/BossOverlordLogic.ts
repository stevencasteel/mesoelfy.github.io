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
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { AITimerID } from '@/engine/ai/AITimerID';
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { PALETTE } from '@/engine/config/Palette';
import { TelegraphBuffer, BeamTelegraph, RingTelegraph, LaneTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { pointToSegmentDist, segmentIntersectsRect } from './SplicerLogic';

/**
 * OVERLORD_CORE — 3-phase sector boss.
 *
 * Bullet language: every volley is a readable geometric figure.
 *   Phase I   KERNEL_AWAKENING : slow rotating rings + aimed 5-shot fans.
 *   Phase II  OVERLOAD_PROTOCOL: counter-rotating double spiral, twin aimed lasers, telegraphed dash slam.
 *   Phase III SYSTEM_MELTDOWN  : rotating 4-way laser cross on a telegraph -> fire -> rest cycle,
 *                                alternating ring bursts + spiral arms streaming between the beams.
 *
 * Laser contract: every beam spends >= 0.6s in 'locking'/'locked' before it may enter 'firing'.
 */

const spawnPhase = new SpawnPhase();

export const BOSS_PHASE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'PHASE I // KERNEL_AWAKENING',
  2: 'PHASE II // OVERLOAD_PROTOCOL',
  3: 'PHASE III // SYSTEM_MELTDOWN',
};

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const BEAM_LENGTH = 46.0;

// --- Phase I tuning ---
const P1_RING_INTERVAL = 1.15;
const P1_RING_COUNT = 14;
const P1_RING_SPEED = 5.0;
const P1_RING_ROTATE_STEP = 0.16; // rad per ring => visibly rotating interleaved rings
const P1_FAN_INTERVAL = 2.3;
const P1_FAN_COUNT = 5;
const P1_FAN_SPREAD = 0.2;
const P1_FAN_SPEED = 8.0;

// --- Phase II tuning ---
const P2_SPIRAL_INTERVAL = 0.2;
const P2_SPIRAL_SPEED = 5.6;
const P2_SPIRAL_STEP = 0.3; // rad per volley
const P2_TWIN_LOCKING = 0.5;
const P2_TWIN_LOCKED = 0.38;
const P2_TWIN_FIRE = 0.34;
const P2_TWIN_SPREAD = 0.36;

// --- Phase III tuning ---
// Meltdown rhythm: a relentless 1.7s cycle. locking + locked = 0.65s >= 0.6s telegraph contract;
// the short rest is the breath between sweeps (the next cross arrives rotated 45 degrees).
const P3_LOCKING = 0.35;
const P3_LOCKED = 0.3;
const P3_FIRING = 0.85;
const P3_REST = 0.2;
const P3_BEAM_SPIN = 0.42; // rad/s, constant through the whole cycle so the telegraph is honest
const P3_BEAM_HALF_WIDTH = 0.7;
const P3_RING_INTERVAL = 1.4;
const P3_RING_COUNT = 14;
const P3_RING_SPEED = 4.8;
const P3_ARM_INTERVAL = 0.32;
const P3_ARM_SPEED = 6.2;

// --- Entrance salvo: three concentric rings the moment the core goes live ---
const ENTRANCE_RINGS = 3;
const ENTRANCE_RING_GAP = 0.35;
const ENTRANCE_RING_COUNT = 16;
const ENTRANCE_SPEEDS = [6.4, 4.8, 3.4] as const;

// Beam colors follow the shared warning language (renderer also enforces it by phase):
// locking/locked = warning yellow-white, firing = red-orange falloff around a white core.
const BEAM_WARN = '#FFE45C';
const BEAM_FIRE = '#FF5A1F';

// Damage (post-hit i-frames gate repeats; see HealthSystem)
const ORB_DAMAGE = 2;
const SOLID_ORB_DAMAGE = 3;
const BEAM_PLAYER_DAMAGE = 4;
const BEAM_PANEL_DAMAGE = 8;
const SLAM_DAMAGE = 4;

// Phase III cycle stage ids (stored in treeState.p3Stage)
const P3_STAGE_LOCKING = 0;
const P3_STAGE_LOCKED = 1;
const P3_STAGE_FIRING = 2;
const P3_STAGE_REST = 3;

// ---------------------------------------------------------------------------
// Zero-allocation telegraph pools. TelegraphBuffer is cleared every fixed tick by BehaviorSystem
// (beams/lanes) and WaveSystem (rings); there is a single Overlord, so recycling a small pool per
// tick is safe and keeps the per-frame hot path allocation-free.
// ---------------------------------------------------------------------------
const BEAM_POOL: BeamTelegraph[] = Array.from({ length: 8 }, () => ({
  x1: 0, y1: 0, x2: 0, y2: 0, width: 0, color: '#FFFFFF', opacity: 0, phase: 'locking' as const,
}));
const RING_POOL: RingTelegraph[] = Array.from({ length: 4 }, () => ({
  x: 0, y: 0, radius: 0, progress: 0, color: '#FFFFFF', opacity: 0,
}));
const LANE_POOL: LaneTelegraph[] = Array.from({ length: 2 }, () => ({
  x1: 0, y1: 0, x2: 0, y2: 0, width: 0, color: '#FFFFFF', opacity: 0,
}));
let poolTick = -1;
let beamCursor = 0;
let ringCursor = 0;
let laneCursor = 0;

const syncPools = (time: number) => {
  if (time !== poolTick) {
    poolTick = time;
    beamCursor = 0;
    ringCursor = 0;
    laneCursor = 0;
  }
};

const pushBeam = (
  x: number, y: number, angle: number, width: number, color: string, opacity: number,
  phase: BeamTelegraph['phase']
) => {
  const b = BEAM_POOL[beamCursor++ % BEAM_POOL.length];
  b.x1 = x;
  b.y1 = y;
  b.x2 = x + Math.cos(angle) * BEAM_LENGTH;
  b.y2 = y + Math.sin(angle) * BEAM_LENGTH;
  b.width = width;
  b.color = color;
  b.opacity = opacity;
  b.phase = phase;
  TelegraphBuffer.pushBeam(b);
};

const pushRing = (x: number, y: number, radius: number, progress: number, color: string, opacity: number) => {
  const r = RING_POOL[ringCursor++ % RING_POOL.length];
  r.x = x;
  r.y = y;
  r.radius = radius;
  r.progress = progress;
  r.color = color;
  r.opacity = opacity;
  TelegraphBuffer.pushRing(r);
};

const pushLane = (x1: number, y1: number, x2: number, y2: number, width: number, color: string, opacity: number) => {
  const l = LANE_POOL[laneCursor++ % LANE_POOL.length];
  l.x1 = x1;
  l.y1 = y1;
  l.x2 = x2;
  l.y2 = y2;
  l.width = width;
  l.color = color;
  l.opacity = opacity;
  TelegraphBuffer.pushLane(l);
};

// ---------------------------------------------------------------------------
// Bullet figures
// ---------------------------------------------------------------------------
const fireOrb = (
  entity: Entity, t: TransformData, ctx: AIContext, angle: number, speed: number, solid: boolean
) => {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  ctx.spawnProjectile(
    t.x + dx * 1.7,
    t.y + dy * 1.7,
    dx * speed,
    dy * speed,
    solid ? SOLID_ORB_DAMAGE : ORB_DAMAGE,
    solid ? WeaponIDs.BOSS_ORB_SOLID : WeaponIDs.BOSS_ORB,
    entity.id as number
  );
};

/** Evenly spaced ring. */
const fireRing = (entity: Entity, t: TransformData, ctx: AIContext, count: number, offset: number, speed: number) => {
  const step = TWO_PI / count;
  for (let i = 0; i < count; i++) fireOrb(entity, t, ctx, offset + i * step, speed, false);
  ctx.playSound('fx_enemy_fire', t.x);
};

/** Aimed fan centred on the player (indestructible: must be dodged, not shot). */
const fireFan = (
  entity: Entity, t: TransformData, ctx: AIContext, aim: number, count: number, spread: number, speed: number
) => {
  const half = (count - 1) * 0.5;
  for (let i = 0; i < count; i++) fireOrb(entity, t, ctx, aim + (i - half) * spread, speed, true);
  ctx.playSound('fx_enemy_fire', t.x);
};

const applyBeamDamage = (
  x1: number, y1: number, angle: number, halfWidth: number, playerDmg: number, panelDmg: number, ctx: AIContext
) => {
  const x2 = x1 + Math.cos(angle) * BEAM_LENGTH;
  const y2 = y1 + Math.sin(angle) * BEAM_LENGTH;

  if (playerDmg > 0) {
    const player = ctx.getPlayerPos();
    if (player && pointToSegmentDist(player.x, player.y, x1, y1, x2, y2) <= halfWidth) {
      ctx.damagePlayer(playerDmg);
    }
  }

  if (panelDmg > 0) {
    const panels = ctx.getAllPanelRects();
    for (let i = 0; i < panels.length; i++) {
      const panel = panels[i];
      if (panel.isDestroyed) continue;
      if (segmentIntersectsRect(x1, y1, x2, y2, panel)) {
        ctx.damagePanel(panel.id as PanelId, panelDmg, { source: { x: x1, y: y1 } });
      }
    }
  }
};

const angleTo = (t: TransformData, x: number, y: number) => Math.atan2(y - t.y, x - t.x);

/** Smooth figure-8 cruise around the throne anchor, always facing the player. */
const steerFigure8 = (
  state: AIStateData, motion: MotionData, transform: TransformData, ctx: AIContext,
  speedMult: number, ampX: number, ampY: number, anchorY: number, px: number, py: number
) => {
  const w = (state.data.weavePhase ?? 0) + ctx.delta * 0.72 * speedMult;
  state.data.weavePhase = w;
  const targetX = Math.sin(w) * ampX;
  const targetY = anchorY + Math.sin(w * 2.0) * ampY;
  const k = Math.min(1, ctx.delta * 5.0);
  motion.vx += ((targetX - transform.x) * 2.6 - motion.vx) * k;
  motion.vy += ((targetY - transform.y) * 2.6 - motion.vy) * k;
  transform.rotation = Math.atan2(py - transform.y, px - transform.x);
};

export const BossOverlordLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const health = entity.getComponent<HealthData>(ComponentType.Health);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect);
    if (!transform || !motion || !state || !health) return;

    syncPools(ctx.time);
    const ts = state.treeState;

    // 1. Tick phase-transition invincibility and protect HP floor while invulnerable
    const maxHp = Math.max(1, health.max);
    if ((health.invincibilityTime ?? 0) > 0) {
      health.invincibilityTime = Math.max(0, health.invincibilityTime - ctx.delta);
      const floorHp = ts.invulnFloorHp ?? 0;
      if (floorHp > 0 && health.current < floorHp) {
        health.current = floorHp;
        if (effect) effect.flash = Math.max(effect.flash, 0.35);
      }
      if (health.invincibilityTime <= 0) ts.invulnFloorHp = 0;
    }

    // 2. Sync Boss HUD stream values
    const curHp = Math.max(0, health.current);
    GameStream.set('BOSS_MAX_HP', maxHp);
    GameStream.set('BOSS_HP', curHp);

    // 3. Phase resolution (>66% P1, 33-66% P2, <33% P3). A requested phase (QA / scripted)
    //    can only push the boss forward; a single burst can never skip Phase II.
    const hpRatio = curHp / maxHp;
    const hpPhase: 1 | 2 | 3 = hpRatio > 0.66 ? 1 : hpRatio > 0.33 ? 2 : 3;
    const requestedPhase = (state.data.bossPhase ?? 1) as 1 | 2 | 3;
    const prevApplied = ts.appliedBossPhase;
    let phase: 1 | 2 | 3 = hpPhase > requestedPhase ? hpPhase : requestedPhase;
    if (prevApplied === 1 && requestedPhase === 1 && phase > 2) phase = 2;

    if (prevApplied !== phase) {
      const isNaturalPhaseAdvance = (prevApplied === 1 && phase === 2) || (prevApplied === 2 && phase === 3);
      if (prevApplied === undefined || prevApplied < 0) {
        // First announcement == materialization: arm the entrance salvo
        ts.entranceRings = ENTRANCE_RINGS;
        ts.entranceTimer = 0;
      }
      ts.appliedBossPhase = phase;
      state.data.bossPhase = phase;
      state.data.beamHitDone = false;
      state.timers[AITimerID.LOCK] = undefined;
      state.timers[AITimerID.BEAM] = undefined;

      if (isNaturalPhaseAdvance) {
        health.invincibilityTime = Math.max(health.invincibilityTime ?? 0, 0.85);
        const minPhaseHp = phase === 2 ? Math.ceil(maxHp * 0.65) : Math.ceil(maxHp * 0.32);
        if (health.current < minPhaseHp) {
          health.current = minPhaseHp;
          GameStream.set('BOSS_HP', health.current);
        }
        ts.invulnFloorHp = health.current;
      }

      if (state.current !== AI_STATE.SPAWN) state.current = AI_STATE.ACTIVE;

      if (phase === 1) {
        state.timers[AITimerID.BOSS_ATTACK] = 0.7; // first ring
        state.timers[AITimerID.PULSE] = 1.6; // first aimed fan
        state.timers[AITimerID.BOSS_ADD] = 4.5;
      } else if (phase === 2) {
        state.timers[AITimerID.PULSE] = 0.35; // spiral starts almost at once
        state.timers[AITimerID.BOSS_ATTACK] = 1.4; // first laser / dash after a beat
      } else {
        ts.p3Stage = P3_STAGE_LOCKING;
        ts.p3Timer = P3_LOCKING;
        ts.p3Hit = 0;
        state.timers[AITimerID.BOSS_ATTACK] = 0.55; // first ring burst
        state.timers[AITimerID.PULSE] = 0.25; // spiral arms
        state.data.lockedAngle = state.data.lockedAngle ?? Math.PI * 0.25;
        ctx.playSound('fx_railgun_charge', transform.x);
      }

      GameStream.set('BOSS_PHASE', phase);
      ctx.emitEvent(GameEvents.BOSS_PHASE_CHANGED, {
        phase,
        label: BOSS_PHASE_LABELS[phase],
        x: transform.x,
        y: transform.y,
      });
      if (prevApplied !== undefined && prevApplied > 0) {
        ctx.emitEvent(GameEvents.SHOCKWAVE, {
          x: transform.x,
          y: transform.y,
          radius: 16,
          color: phase === 3 ? PALETTE.RED.CRITICAL : PALETTE.EMBER.CORE,
          intensity: 1.0,
        });
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.65 });
        ctx.playSound('fx_boss_phase', transform.x);
        if (effect) effect.flash = 1.0;
      }
    } else {
      GameStream.set('BOSS_PHASE', phase);
    }

    // Spawn 2 Aegis escorts once upon entering Phase 2+
    if (phase >= 2 && !state.data.bossPhase2EscortsSpawned) {
      state.data.bossPhase2EscortsSpawned = true;
      ctx.spawnEnemy(EnemyTypes.AEGIS, transform.x - 3.8, transform.y - 0.8);
      ctx.spawnEnemy(EnemyTypes.AEGIS, transform.x + 3.8, transform.y - 0.8);
    }

    // Gate on spawn materialization
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const params = ctx.config.enemies[EnemyTypes.BOSS_OVERLORD]?.params || {};
    const anchorY = params.anchorY ?? 2.6;
    const fig8AmpX = params.fig8AmpX ?? 6.5;
    const fig8AmpY = params.fig8AmpY ?? 1.4;
    const addInterval = params.addInterval ?? 6.0;
    const dashTelegraph = params.dashTelegraph ?? 0.65;
    const dashSpeed = params.dashSpeed ?? 25.0;
    const spinSpeed = params.spinSpeed ?? 1.8;

    const tempo = phase === 3 ? 1.4 : 1.0;
    const player = ctx.getPlayerPos();
    const px = player ? player.x : 0;
    const py = player ? player.y : 0;

    if (visual) visual.rotation += spinSpeed * tempo * ctx.delta;

    // Entrance salvo (any phase): fast outer ring, then two slower, half-step offset rings so the
    // arena fills with nested expanding circles right after the materialization shockwave.
    const entranceLeft = ts.entranceRings ?? 0;
    if (entranceLeft > 0) {
      const et = (ts.entranceTimer ?? 0) - ctx.delta;
      if (et <= 0) {
        const k = ENTRANCE_RINGS - entranceLeft;
        fireRing(entity, transform, ctx, ENTRANCE_RING_COUNT, k * (Math.PI / ENTRANCE_RING_COUNT), ENTRANCE_SPEEDS[k]);
        ts.entranceRings = entranceLeft - 1;
        ts.entranceTimer = ENTRANCE_RING_GAP;
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.3 });
        if (effect) effect.flash = 1.0;
      } else {
        ts.entranceTimer = et;
      }
    }

    // =========================================================================
    // PHASE I — slow rotating rings + aimed 5-shot fans
    // =========================================================================
    if (phase === 1) {
      steerFigure8(state, motion, transform, ctx, 1.0, fig8AmpX, fig8AmpY, anchorY, px, py);

      const ringT = (state.timers[AITimerID.BOSS_ATTACK] ?? P1_RING_INTERVAL) - ctx.delta;
      state.timers[AITimerID.BOSS_ATTACK] = ringT;
      const ringProgress = 1 - Math.max(0, Math.min(1, ringT / P1_RING_INTERVAL));
      pushRing(transform.x, transform.y, 3.1, ringProgress, PALETTE.EMBER.CORE, 0.4 + ringProgress * 0.3);

      if (ringT <= 0) {
        state.timers[AITimerID.BOSS_ATTACK] = P1_RING_INTERVAL;
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;
        fireRing(entity, transform, ctx, P1_RING_COUNT, idx * P1_RING_ROTATE_STEP, P1_RING_SPEED);
      }

      const fanT = (state.timers[AITimerID.PULSE] ?? P1_FAN_INTERVAL) - ctx.delta;
      state.timers[AITimerID.PULSE] = fanT;
      if (fanT <= 0) {
        state.timers[AITimerID.PULSE] = P1_FAN_INTERVAL;
        const aim = player ? angleTo(transform, player.x, player.y) : -HALF_PI;
        fireFan(entity, transform, ctx, aim, P1_FAN_COUNT, P1_FAN_SPREAD, P1_FAN_SPEED);
        if (effect) effect.flash = Math.max(effect.flash, 0.4);
      }

      state.timers[AITimerID.BOSS_ADD] = (state.timers[AITimerID.BOSS_ADD] ?? addInterval) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ADD]! <= 0) {
        state.timers[AITimerID.BOSS_ADD] = addInterval;
        if (ctx.getAllEnemies().length < 24) {
          ctx.spawnEnemy(EnemyTypes.DRILLER, transform.x - 2.8, transform.y - 1.4);
          ctx.spawnEnemy(EnemyTypes.DRILLER, transform.x + 2.8, transform.y - 1.4);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE II — counter-rotating double spiral + twin aimed lasers + dash slam
    // =========================================================================
    if (phase === 2) {
      const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 - 2.4 : 13.5;
      const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 - 2.0 : 7.0;
      const beamBusy =
        state.current === AI_STATE.LOCKED ||
        state.current === AI_STATE.FIRE_BEAM ||
        state.current === AI_STATE.DASH_SLAM;

      // Double spiral (arm pair A clockwise, arm pair B counter-clockwise). Pauses while a
      // laser is about to fire / firing or the boss is slamming, so those stay readable.
      if (!beamBusy) {
        state.timers[AITimerID.PULSE] = (state.timers[AITimerID.PULSE] ?? P2_SPIRAL_INTERVAL) - ctx.delta;
        if (state.timers[AITimerID.PULSE]! <= 0) {
          state.timers[AITimerID.PULSE] = P2_SPIRAL_INTERVAL;
          const theta = (ts.spiralTheta ?? 0) + P2_SPIRAL_STEP;
          ts.spiralTheta = theta;
          fireOrb(entity, transform, ctx, theta, P2_SPIRAL_SPEED, false);
          fireOrb(entity, transform, ctx, theta + Math.PI, P2_SPIRAL_SPEED, false);
          fireOrb(entity, transform, ctx, -theta + HALF_PI, P2_SPIRAL_SPEED, true);
          fireOrb(entity, transform, ctx, -theta - HALF_PI, P2_SPIRAL_SPEED, true);
          const volley = (ts.spiralVolley ?? 0) + 1;
          ts.spiralVolley = volley;
          if ((volley & 3) === 0) ctx.playSound('fx_enemy_fire', transform.x);
        }
      }

      // Active Dash Slam
      if (state.current === AI_STATE.DASH_SLAM) {
        const tx = state.data.bossDashTargetX ?? 0;
        const ty = state.data.bossDashTargetY ?? 0;
        const lockTimer = state.timers[AITimerID.LOCK] ?? 0;

        if (lockTimer > 0) {
          motion.vx *= Math.max(0, 1 - ctx.delta * 10);
          motion.vy *= Math.max(0, 1 - ctx.delta * 10);
          const nextLock = lockTimer - ctx.delta;
          state.timers[AITimerID.LOCK] = nextLock;
          const progress = Math.max(0, Math.min(1, 1 - nextLock / dashTelegraph));
          pushLane(transform.x, transform.y, tx, ty, 3.1, PALETTE.EMBER.CORE, 0.55 + progress * 0.45);
          transform.rotation = Math.atan2(ty - transform.y, tx - transform.x);
          return;
        }

        const dx = tx - transform.x;
        const dy = ty - transform.y;
        const dist = Math.hypot(dx, dy);
        const slamTime = (state.timers[AITimerID.BEAM] ?? 0.75) - ctx.delta;
        state.timers[AITimerID.BEAM] = slamTime;
        pushLane(transform.x, transform.y, tx, ty, 2.9, PALETTE.EMBER.PRIMARY, 0.94);

        if (dist <= 1.2 || slamTime <= 0) {
          motion.vx = 0;
          motion.vy = 0;
          ctx.emitEvent(GameEvents.SHOCKWAVE, {
            x: transform.x,
            y: transform.y,
            radius: 13,
            color: PALETTE.EMBER.CORE,
            intensity: 0.95,
          });
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.55 });
          ctx.playSound('fx_impact_heavy', transform.x);
          // Impact ring: 12-way, offset half a step from the last ring
          fireRing(entity, transform, ctx, 12, Math.PI / 12, 7.0);
          if (player && Math.hypot(player.x - transform.x, player.y - transform.y) <= 2.9) {
            ctx.damagePlayer(SLAM_DAMAGE);
          }
          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.1;
          return;
        }

        motion.vx = (dx / dist) * dashSpeed;
        motion.vy = (dy / dist) * dashSpeed;
        transform.rotation = Math.atan2(dy, dx);
        return;
      }

      // Twin aimed lasers: locking (tracks) 0.5s -> locked (frozen) 0.38s -> firing 0.34s
      if (state.current === AI_STATE.LOCKING || state.current === AI_STATE.LOCKED || state.current === AI_STATE.FIRE_BEAM) {
        motion.vx *= Math.max(0, 1 - ctx.delta * 8);
        motion.vy *= Math.max(0, 1 - ctx.delta * 8);

        const ppx = player ? player.x : 0;
        const ppy = player ? player.y : 0;
        const baseAngle = state.data.lockedAngle ?? angleTo(transform, ppx, ppy);

        if (state.current === AI_STATE.LOCKING) {
          let diff = angleTo(transform, ppx, ppy) - baseAngle;
          while (diff > Math.PI) diff -= TWO_PI;
          while (diff < -Math.PI) diff += TWO_PI;
          const curA = baseAngle + diff * Math.min(1, ctx.delta * 2.8);
          state.data.lockedAngle = curA;
          const timer = (state.timers[AITimerID.LOCK] ?? P2_TWIN_LOCKING) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          const flicker = 0.55 + 0.35 * Math.abs(Math.sin(ctx.time * 38));
          pushBeam(transform.x, transform.y, curA - P2_TWIN_SPREAD, 0.3, BEAM_WARN, flicker, 'locking');
          pushBeam(transform.x, transform.y, curA + P2_TWIN_SPREAD, 0.3, BEAM_WARN, flicker, 'locking');
          if (timer <= 0) {
            state.current = AI_STATE.LOCKED;
            state.timers[AITimerID.LOCK] = P2_TWIN_LOCKED;
            if (effect) effect.flash = 0.65;
          }
          return;
        }

        if (state.current === AI_STATE.LOCKED) {
          const timer = (state.timers[AITimerID.LOCK] ?? P2_TWIN_LOCKED) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          pushBeam(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, 0.45, BEAM_WARN, 0.96, 'locked');
          pushBeam(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, 0.45, BEAM_WARN, 0.96, 'locked');
          if (timer <= 0) {
            state.current = AI_STATE.FIRE_BEAM;
            state.timers[AITimerID.BEAM] = P2_TWIN_FIRE;
            state.data.beamHitDone = false;
          }
          return;
        }

        // FIRE_BEAM: player damage every tick (i-frames gate repeats), panels once per volley
        const firstTick = !state.data.beamHitDone;
        if (firstTick) {
          state.data.beamHitDone = true;
          ctx.playSound('fx_railgun_fire', transform.x);
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.48 });
        }
        applyBeamDamage(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, 0.85, BEAM_PLAYER_DAMAGE, firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);
        applyBeamDamage(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, 0.85, BEAM_PLAYER_DAMAGE, firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);

        const timer = (state.timers[AITimerID.BEAM] ?? P2_TWIN_FIRE) - ctx.delta;
        state.timers[AITimerID.BEAM] = timer;
        const w = 1.35 * (0.65 + Math.max(0.4, timer / P2_TWIN_FIRE) * 0.35);
        pushBeam(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, w, BEAM_FIRE, 1.0, 'firing');
        pushBeam(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, w, BEAM_FIRE, 1.0, 'firing');
        if (timer <= 0) {
          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.0;
        }
        return;
      }

      // Cruise in figure-8 between set pieces
      steerFigure8(state, motion, transform, ctx, 1.15, fig8AmpX, fig8AmpY, anchorY, px, py);
      state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? 1.0) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;
        const ppx = player ? player.x : 0;
        const ppy = player ? player.y : 0;

        if (idx % 2 === 1) {
          state.current = AI_STATE.LOCKING;
          state.timers[AITimerID.LOCK] = P2_TWIN_LOCKING;
          state.data.lockedAngle = angleTo(transform, ppx, ppy);
          state.data.beamHitDone = false;
          ctx.playSound('fx_railgun_charge', transform.x);
        } else {
          state.current = AI_STATE.DASH_SLAM;
          state.data.bossDashTargetX = Math.max(-halfW, Math.min(halfW, ppx));
          state.data.bossDashTargetY = Math.max(-halfH, Math.min(halfH, ppy));
          state.timers[AITimerID.LOCK] = dashTelegraph;
          state.timers[AITimerID.BEAM] = 0.75;
          ctx.playSound('fx_railgun_charge', transform.x);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE III — SYSTEM_MELTDOWN
    // Rotating 4-way laser cross: locking 0.35s -> locked 0.3s -> firing 0.85s -> rest 0.2s.
    // Ring bursts alternate their offset; spiral arms stream along the cross's bisectors, so
    // the bullets trail the beams and carve four rotating safe lanes.
    // =========================================================================
    steerFigure8(state, motion, transform, ctx, tempo, fig8AmpX, fig8AmpY, anchorY, px, py);

    const beamAngle = (state.data.lockedAngle ?? Math.PI * 0.25) + ctx.delta * P3_BEAM_SPIN;
    state.data.lockedAngle = beamAngle;

    // Alternating ring bursts (+ meltdown shockwave pulse on each burst)
    state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? P3_RING_INTERVAL) - ctx.delta;
    if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
      state.timers[AITimerID.BOSS_ATTACK] = P3_RING_INTERVAL;
      const idx = (state.data.bossPatternIndex ?? 0) + 1;
      state.data.bossPatternIndex = idx;
      const offset = beamAngle + ((idx & 1) === 0 ? 0 : Math.PI / P3_RING_COUNT);
      fireRing(entity, transform, ctx, P3_RING_COUNT, offset, P3_RING_SPEED);
      ctx.emitEvent(GameEvents.SHOCKWAVE, {
        x: transform.x,
        y: transform.y,
        radius: 12,
        color: PALETTE.RED.CRITICAL,
        intensity: 0.8,
      });
      ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.25 });
    }

    // Spiral arms on the bisectors between the beams
    state.timers[AITimerID.PULSE] = (state.timers[AITimerID.PULSE] ?? P3_ARM_INTERVAL) - ctx.delta;
    if (state.timers[AITimerID.PULSE]! <= 0) {
      state.timers[AITimerID.PULSE] = P3_ARM_INTERVAL;
      const armVolley = (ts.armVolley ?? 0) + 1;
      ts.armVolley = armVolley;
      const solid = (armVolley & 1) === 0;
      for (let k = 0; k < 4; k++) {
        fireOrb(entity, transform, ctx, beamAngle + Math.PI * 0.25 + k * HALF_PI, P3_ARM_SPEED, solid);
      }
    }

    // Pulsing meltdown warning ring around the core
    pushRing(transform.x, transform.y, 3.3, (ctx.time * 1.6) % 1, PALETTE.RED.CRITICAL, 0.58);

    // Laser cross cycle
    let stage = ts.p3Stage ?? P3_STAGE_LOCKING;
    let stageTimer = (ts.p3Timer ?? P3_LOCKING) - ctx.delta;

    if (stageTimer <= 0) {
      if (stage === P3_STAGE_LOCKING) {
        stage = P3_STAGE_LOCKED;
        stageTimer = P3_LOCKED;
        if (effect) effect.flash = Math.max(effect.flash, 0.6);
      } else if (stage === P3_STAGE_LOCKED) {
        stage = P3_STAGE_FIRING;
        stageTimer = P3_FIRING;
        ts.p3Hit = 0;
      } else if (stage === P3_STAGE_FIRING) {
        stage = P3_STAGE_REST;
        stageTimer = P3_REST;
      } else {
        stage = P3_STAGE_LOCKING;
        stageTimer = P3_LOCKING;
        // Next cross arrives rotated 45 degrees: the telegraph, not habit, tells you where it lands
        state.data.lockedAngle = beamAngle + Math.PI * 0.25;
        ctx.playSound('fx_railgun_charge', transform.x);
      }
    }
    ts.p3Stage = stage;
    ts.p3Timer = stageTimer;
    state.current = stage === P3_STAGE_FIRING ? AI_STATE.FIRE_BEAM : stage === P3_STAGE_REST ? AI_STATE.ACTIVE : AI_STATE.LOCKED;

    const crossAngle = state.data.lockedAngle;
    if (stage === P3_STAGE_LOCKING) {
      const flicker = 0.45 + 0.4 * Math.abs(Math.sin(ctx.time * 42));
      for (let k = 0; k < 4; k++) {
        pushBeam(transform.x, transform.y, crossAngle + k * HALF_PI, 0.28, BEAM_WARN, flicker, 'locking');
      }
    } else if (stage === P3_STAGE_LOCKED) {
      for (let k = 0; k < 4; k++) {
        pushBeam(transform.x, transform.y, crossAngle + k * HALF_PI, 0.45, BEAM_WARN, 0.96, 'locked');
      }
    } else if (stage === P3_STAGE_FIRING) {
      const firstTick = (ts.p3Hit ?? 0) === 0;
      if (firstTick) {
        ts.p3Hit = 1;
        ctx.playSound('fx_railgun_fire', transform.x);
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.5 });
      }
      const frac = Math.max(0, stageTimer / P3_FIRING);
      const w = 1.3 * (0.78 + frac * 0.22);
      for (let k = 0; k < 4; k++) {
        const ang = crossAngle + k * HALF_PI;
        applyBeamDamage(transform.x, transform.y, ang, P3_BEAM_HALF_WIDTH, BEAM_PLAYER_DAMAGE,
          firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);
        pushBeam(transform.x, transform.y, ang, w, BEAM_FIRE, 1.0, 'firing');
      }
    }
  },
};
