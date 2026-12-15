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
import { EnemyTypes, EnemyType, WeaponIDs } from '@/engine/config/Identifiers';
import { BOSS_SPAWN_POS } from '@/engine/config/Scenarios';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { TelegraphBuffer, BeamTelegraph, RingTelegraph, LaneTelegraph } from '@/engine/graphics/TelegraphBuffer';
import {
  ArenaSafeRect,
  BOSS_BASE_SCALE,
  BOSS_HEADER_MARGIN,
  BOSS_P3_GROW,
  BOSS_P3_GROW_RATE,
  BOSS_RIM_PER_SCALE,
  bossSilhouetteRadius,
  getArenaSafeRect,
  getBossSteadyScale,
} from '@/engine/config/ArenaSafeArea';
import { pointToSegmentDist, segmentIntersectsRect } from './SplicerLogic';

/**
 * OVERLORD_CORE — 3-phase sector boss.
 *
 * Bullet language: every volley is a readable geometric figure, built from two orb kinds
 * (NieR split): BOSS_ORB_SOLID = indestructible (player fire passes through: dodge it) and
 * BOSS_ORB = destructible (any player shot pops it).
 *   Phase I   KERNEL_AWAKENING : the core hovers on its throne and breathes crisp concentric rings
 *                                (same speed, same centre, fixed cadence). Rings are SOLID walls with a
 *                                destructible GATE on the ship's bearing: shoot the gate open or slip
 *                                through the gap ring between two gate posts.
 *   Phase II  OVERLOAD_PROTOCOL: counter-rotating double spiral (one arm pair of each kind), twin aimed
 *                                lasers 63 deg apart bracketing the ship, telegraphed dash slam.
 *   Phase III SYSTEM_MELTDOWN  : two laser PAIRS on a staggered cycle. Each pair is a V of two beams
 *                                63 deg apart; the pairs interleave on a 31.5 deg comb that sweeps the
 *                                lower arena, so while one pair fires the other sits in
 *                                'locking'/'locked' on its exact future lanes between them.
 *                                Mixed solid/destructible rings + spiral arms stream between the lanes.
 *
 * Laser contract (Round 4): every beam spends >= 0.6s in 'locking'/'locked' on the exact angle it
 * will fire along (beams never rotate once telegraphed); (x1,y1) is the EMITTER on the armour rim
 * and (x2,y2) extends away from it; for 'locking'/'locked' `opacity` is the 0 -> 1 progress through
 * that phase (1 = about to advance), which the renderer draws as the countdown sweep.
 *
 * Framing: the hover anchor is kept low enough that the full silhouette - including the phase-3
 * swell, read live from the renderer - stays below the HUD header band (see ArenaSafeArea).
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

// --- Framing: the silhouette (incl. phase-3 swell) stays below the header band
/** The core never hovers below this (keeps clear of the player's lower-arena start area). */
const BOSS_MIN_CENTER_Y = 0.0;
/** While above its framing band the core may sink this fast (phase-3 swell / late materialization). */
const BOSS_REFRAME_SPEED = 3.0;

// --- Phase I tuning: one ring every 0.7s at one speed => evenly spaced concentric circles (3.5u apart)
const P1_RING_INTERVAL = 0.7;
/**
 * Phase I rings are solid walls with three destructible gates 120 deg apart, one on the ship's
 * bearing; orbs within this angle of a gate centre can be shot (~40% of each ring).
 */
const P1_GATE_HALF_ANGLE = 0.42;
/** Every Phase I ring also breathes a light shockwave through the floor grid. */
const P1_BREATH_RADIUS = 10;
const P1_BREATH_INTENSITY = 0.5;
const P1_RING_COUNT = 16;
const P1_RING_SPEED = 5.0;
const P1_FIRST_RING = 0.05; // the entrance ring leaves the moment the core goes live
const P1_FIRST_ADDS = 1.6;
// The core barely sways while it breathes rings, so every ring shares (almost) one centre
const P1_HOVER_AMP_X = 0.5;
const P1_HOVER_AMP_Y = 0.2;
const P1_HOVER_RATE = 0.5;
const P1_MAX_SPEED = 0.35;
const BOSS_THRONE_X = BOSS_SPAWN_POS.x;

// --- Phase II tuning ---
const P2_SPIRAL_INTERVAL = 0.2;
const P2_SPIRAL_SPEED = 5.6;
const P2_SPIRAL_STEP = 0.3; // rad per volley
const P2_TWIN_LOCKING = 0.5;
const P2_TWIN_LOCKED = 0.4;
const P2_TWIN_FIRE = 0.34;
/** Half-angle of the twin pair: 0.55 rad => the two lethal beams fan 63 deg apart (two clear beams). */
export const P2_TWIN_SPREAD = 0.55;

// --- Phase III tuning: staggered beam pairs. Each pair: telegraph 0.9s (locking 0.5 + locked 0.4)
// then fire 0.9s; pair B runs half a cycle behind pair A, so from 0.9s on one pair is always firing
// while the other shows its next lane.
export const P3_LOCKING = 0.5;
export const P3_LOCKED = 0.4;
export const P3_TELEGRAPH = P3_LOCKING + P3_LOCKED;
export const P3_FIRING = 0.9;
const P3_CYCLE = P3_TELEGRAPH + P3_FIRING;
/**
 * Meltdown comb: lanes sit on a fixed 31.5 deg lattice across the lower arena (6 lanes from
 * ~11 deg below horizontal on one side to the other, half a step off straight down). A pair fires
 * lanes {s, s+2} (63 deg apart, a clear V); the next pair takes {s+-1, s+-1+2}, i.e. its lanes sit
 * between the firing ones, and the start index ping-pongs across the comb.
 */
export const P3_LANE_STEP = 0.55;
const P3_LANES = 6;
const P3_LANE_BASE = -HALF_PI - (P3_LANES - 1) * 0.5 * P3_LANE_STEP;
/** Pair start positions s = 0..P3_LANES-3, walked as a ping-pong (period 2 * (P3_LANES - 3)). */
const P3_PAIR_STARTS = P3_LANES - 2;
const P3_PINGPONG_PERIOD = 2 * (P3_PAIR_STARTS - 1);
export const P3_PAIR_SPREAD = 2 * P3_LANE_STEP;
const P3_BEAM_HALF_WIDTH = 0.7;
const P3_RING_INTERVAL = 1.4;
const P3_RING_COUNT = 14;
const P3_RING_SPEED = 4.8;
const P3_ARM_INTERVAL = 0.32;
const P3_ARM_SPEED = 6.2;
/** The meltdown core barely drifts, so a lane's origin moves far less than its lethal half-width. */
const P3_MAX_SPEED = 0.45;

// --- Phase II/III breach adds: drillers warp in at the arena edge (telegraphed) and go for the panels
const P2_ADD_INTERVAL = 2.2;
const P3_ADD_INTERVAL = 1.3;
const LATE_ADD_FIRST = 0.6;
const ADD_CAP = 24;

// --- Entrance salvo when the core materializes straight into Phase II/III ---
const ENTRANCE_RINGS = 3;
const ENTRANCE_RING_GAP = 0.4;
const ENTRANCE_RING_COUNT = 16;
const ENTRANCE_SPEED = 5.0;

// Colour grammar (renderer also enforces it by phase): telegraphs = white outline + red fill sweep,
// lethal beams = white core + red-orange falloff. No yellow / amber / gold anywhere.
const BEAM_WARN = '#FFFFFF';
const BEAM_FIRE = '#FF5A1F';
const TELEGRAPH_RED = '#FF3B30';
const BOSS_CRIMSON = '#C8102E';

// Damage (post-hit i-frames gate repeats; see HealthSystem)
const ORB_DAMAGE = 2;
const SOLID_ORB_DAMAGE = 2;
const BEAM_PLAYER_DAMAGE = 4;
const BEAM_PANEL_DAMAGE = 8;
const SLAM_DAMAGE = 4;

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

/**
 * Beam from the core at (cx, cy) along `angle`: the emitter (x1,y1) sits on the armour rim at
 * radius `rim`, and the beam extends BEAM_LENGTH away from it.
 */
const pushBeam = (
  cx: number, cy: number, angle: number, rim: number, width: number, color: string, opacity: number,
  phase: BeamTelegraph['phase']
) => {
  const b = BEAM_POOL[beamCursor++ % BEAM_POOL.length];
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  b.x1 = cx + c * rim;
  b.y1 = cy + sn * rim;
  b.x2 = b.x1 + c * BEAM_LENGTH;
  b.y2 = b.y1 + sn * BEAM_LENGTH;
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

// Ring orb kinds (see CombatHandlers.handleBulletClash: solid orbs are immune, the rest pop).
/** Solid wall with three destructible gates (at `gateAngle` and +-120 deg): orbs within `gateHalfAngle` pop. */
const RING_GATE = 1;
const GATE_SPACING = (Math.PI * 2) / 3;
/** Solid / destructible alternate around the ring (both kinds in every still). */
const RING_ALTERNATE = 2;

const angleGap = (a: number, b: number): number => {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  else if (d < -Math.PI) d += TWO_PI;
  return Math.abs(d);
};

/** Evenly spaced ring from the core centre; `kind` decides which orbs are solid. */
const fireRing = (
  entity: Entity, t: TransformData, ctx: AIContext, count: number, offset: number, speed: number,
  kind: number, gateAngle = 0, gateHalfAngle = 0
) => {
  const step = TWO_PI / count;
  for (let i = 0; i < count; i++) {
    const a = offset + i * step;
    let solid: boolean;
    if (kind === RING_GATE) {
      solid =
        angleGap(a, gateAngle) > gateHalfAngle &&
        angleGap(a, gateAngle + GATE_SPACING) > gateHalfAngle &&
        angleGap(a, gateAngle - GATE_SPACING) > gateHalfAngle;
    } else if (kind === RING_ALTERNATE) {
      solid = (i & 1) === 0;
    } else {
      solid = false; // all destructible
    }
    fireOrb(entity, t, ctx, a, speed, solid);
  }
  ctx.playSound('fx_enemy_fire', t.x);
};

/** Lethal segment of a beam leaving the rim (radius `rim`) of the core at (cx, cy). */
const applyBeamDamage = (
  cx: number, cy: number, angle: number, rim: number, halfWidth: number, playerDmg: number,
  panelDmg: number, ctx: AIContext
) => {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const x1 = cx + c * rim;
  const y1 = cy + sn * rim;
  const x2 = x1 + c * BEAM_LENGTH;
  const y2 = y1 + sn * BEAM_LENGTH;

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

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---------------------------------------------------------------------------
// Framing (header-safe hover band) + emitter rim
// ---------------------------------------------------------------------------
const SAFE_RECT: ArenaSafeRect = { left: 0, right: 0, top: 0, bottom: 0 };

/**
 * Tracks the boss's steady render scale (modelled phase-3 swell, or the renderer's live scale minus
 * transient hit pulses if larger; lightly smoothed so lanes never jitter), stores the emitter rim
 * radius in `ts.rimRadius`, and returns the highest centre Y at which the full silhouette still
 * clears the header band.
 */
const frameBoss = (
  ts: Record<string, number>, phase: number, delta: number, visual: RenderTransform | undefined
): number => {
  const grow = (ts.p3Grow ?? 0) + ((phase >= 3 ? 1 : 0) - (ts.p3Grow ?? 0)) * Math.min(1, delta * BOSS_P3_GROW_RATE);
  ts.p3Grow = grow;
  const modelled = BOSS_BASE_SCALE * (1 + (BOSS_P3_GROW - 1) * grow);
  const dyn = visual ? Math.max(visual.dynamicScaleX, visual.dynamicScaleY) : 1;
  const live = getBossSteadyScale(modelled, dyn);
  const prev = ts.renderScale ?? live;
  const scale = prev + (live - prev) * Math.min(1, delta * 6);
  ts.renderScale = scale;
  ts.rimRadius = scale * BOSS_RIM_PER_SCALE;
  getArenaSafeRect(0, SAFE_RECT);
  return Math.max(BOSS_MIN_CENTER_Y, SAFE_RECT.top - BOSS_HEADER_MARGIN - bossSilhouetteRadius(scale));
};

/** Gentle hover around (anchorX, anchorY) with a hard speed cap (Phase I rings / Phase III lanes). */
const steerHover = (
  state: AIStateData, motion: MotionData, transform: TransformData, ctx: AIContext,
  anchorX: number, anchorY: number, ampX: number, ampY: number, rate: number, maxSpeed: number,
  px: number, py: number, maxCenterY: number
) => {
  const w = (state.data.weavePhase ?? 0) + ctx.delta * rate;
  state.data.weavePhase = w;
  const targetX = anchorX + Math.sin(w) * ampX;
  const targetY = Math.min(maxCenterY, anchorY + Math.sin(w * 2.0) * ampY);
  const k = Math.min(1, ctx.delta * 5.0);
  motion.vx += ((targetX - transform.x) * 1.6 - motion.vx) * k;
  motion.vy += ((targetY - transform.y) * 1.6 - motion.vy) * k;
  if (transform.y > maxCenterY + 0.05) {
    // Above the framing band (phase-3 swell, late materialization): sink quickly into frame. Only
    // the descent is fast; sideways drift stays capped so warned lanes barely translate.
    if (motion.vx > maxSpeed) motion.vx = maxSpeed;
    else if (motion.vx < -maxSpeed) motion.vx = -maxSpeed;
    if (motion.vy < -BOSS_REFRAME_SPEED) motion.vy = -BOSS_REFRAME_SPEED;
    else if (motion.vy > 0) motion.vy = 0;
  } else {
    const sp = Math.hypot(motion.vx, motion.vy);
    if (sp > maxSpeed) {
      motion.vx *= maxSpeed / sp;
      motion.vy *= maxSpeed / sp;
    }
  }
  transform.rotation = Math.atan2(py - transform.y, px - transform.x);
};

/** Smooth figure-8 cruise around the throne anchor, always facing the player. */
const steerFigure8 = (
  state: AIStateData, motion: MotionData, transform: TransformData, ctx: AIContext,
  speedMult: number, ampX: number, ampY: number, anchorY: number, px: number, py: number,
  maxCenterY: number
) => {
  const w = (state.data.weavePhase ?? 0) + ctx.delta * 0.72 * speedMult;
  state.data.weavePhase = w;
  const targetX = Math.sin(w) * ampX;
  const targetY = Math.min(maxCenterY, anchorY + Math.sin(w * 2.0) * ampY);
  const k = Math.min(1, ctx.delta * 5.0);
  motion.vx += ((targetX - transform.x) * 2.6 - motion.vx) * k;
  motion.vy += ((targetY - transform.y) * 2.6 - motion.vy) * k;
  transform.rotation = Math.atan2(py - transform.y, px - transform.x);
};

/**
 * Telegraphed escort / add. The stage director clamps the warning ring into the arena safe area,
 * fans it away from other pending rings and keeps it off the Overlord's silhouette.
 */
const summon = (ctx: AIContext, type: EnemyType, x: number, y: number) => {
  ctx.spawnEnemyTelegraphed(type, x, y);
};

/**
 * One telegraphed driller at a random point along the left, right or bottom arena edge (never the
 * top edge: that is the header band and the Overlord's own throne).
 */
const tickEdgeAdds = (state: AIStateData, ctx: AIContext, interval: number) => {
  const t = (state.timers[AITimerID.BOSS_ADD] ?? interval) - ctx.delta;
  if (t > 0) {
    state.timers[AITimerID.BOSS_ADD] = t;
    return;
  }
  state.timers[AITimerID.BOSS_ADD] = interval;
  if (ctx.getAllEnemies().length >= ADD_CAP) return;
  getArenaSafeRect(1.2, SAFE_RECT);
  const edge = Math.floor(Math.random() * 3);
  const u = Math.random();
  const midY = (SAFE_RECT.top + SAFE_RECT.bottom) * 0.5;
  if (edge === 0) summon(ctx, EnemyTypes.DRILLER, SAFE_RECT.left + u * (SAFE_RECT.right - SAFE_RECT.left), SAFE_RECT.bottom);
  else if (edge === 1) summon(ctx, EnemyTypes.DRILLER, SAFE_RECT.left, SAFE_RECT.bottom + u * (midY - SAFE_RECT.bottom));
  else summon(ctx, EnemyTypes.DRILLER, SAFE_RECT.right, SAFE_RECT.bottom + u * (midY - SAFE_RECT.bottom));
};

/** Phase III pair state: 0 = inactive (pair B before its first cycle), 1 locking, 2 locked, 3 firing. */
const P3_PAIR_OFF = 0;
const P3_PAIR_LOCKING = 1;
const P3_PAIR_LOCKED = 2;
const P3_PAIR_FIRING = 3;

interface P3PairClock {
  stage: number;
  cycle: number;
  within: number;
}
const P3_PAIR_A: P3PairClock = { stage: P3_PAIR_OFF, cycle: -1, within: 0 };
const P3_PAIR_B: P3PairClock = { stage: P3_PAIR_OFF, cycle: -1, within: 0 };

/** Where pair `k` (0 = A, 1 = B) is in its cycle at meltdown clock `clock` (written into `out`). */
const p3PairStage = (clock: number, k: 0 | 1, out: P3PairClock): P3PairClock => {
  const local = clock - k * P3_TELEGRAPH;
  if (local < 0) {
    out.stage = P3_PAIR_OFF;
    out.cycle = -1;
    out.within = 0;
    return out;
  }
  const cycle = Math.floor(local / P3_CYCLE);
  const within = local - cycle * P3_CYCLE;
  out.stage = within < P3_LOCKING ? P3_PAIR_LOCKING : within < P3_TELEGRAPH ? P3_PAIR_LOCKED : P3_PAIR_FIRING;
  out.cycle = cycle;
  out.within = within;
  return out;
};

/** Comb lane angle for lattice index k (0 .. P3_LANES-1). */
const p3LaneAngle = (k: number) => P3_LANE_BASE + k * P3_LANE_STEP;

/** First lane of the m-th pair start (A cycles are m = 2n, B cycles m = 2n+1): ping-pong walk. */
const p3PairFirstLane = (combStart: number, m: number): number => {
  let v = (combStart + m) % P3_PINGPONG_PERIOD;
  if (v < 0) v += P3_PINGPONG_PERIOD;
  return v < P3_PAIR_STARTS ? v : P3_PINGPONG_PERIOD - v;
};

/**
 * Ping-pong offset so the first pair brackets the ship (its V opens around the ship's bearing:
 * the opening warning is a read, not an instant hit) and walks toward the side with more comb.
 */
const p3CombStartFor = (bearing: number): number => {
  let rel = (bearing - P3_LANE_BASE) % TWO_PI;
  if (rel < 0) rel += TWO_PI;
  // Bearings above the horizon fold onto the nearest end of the comb
  const kRaw = rel > Math.PI + 0.5 * (P3_LANES - 1) * P3_LANE_STEP ? 0 : Math.round(rel / P3_LANE_STEP);
  const kp = Math.max(1, Math.min(P3_LANES - 2, kRaw));
  const s = Math.max(0, Math.min(P3_PAIR_STARTS - 1, kp - 1));
  // Ascending half of the ping-pong if more room lies above s, descending otherwise
  return s <= (P3_PAIR_STARTS - 1) * 0.5 ? s : (P3_PINGPONG_PERIOD - s) % P3_PINGPONG_PERIOD;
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
      const isMaterialization = prevApplied === undefined || prevApplied < 0;
      if (isMaterialization && phase !== 1) {
        // Straight into a later phase: open with the concentric entrance salvo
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
        state.timers[AITimerID.BOSS_ATTACK] = P1_FIRST_RING;
        state.timers[AITimerID.BOSS_ADD] = P1_FIRST_ADDS;
      } else if (phase === 2) {
        state.timers[AITimerID.PULSE] = 0.35; // spiral starts almost at once
        state.timers[AITimerID.BOSS_ATTACK] = 1.4; // first laser / dash after a beat
        state.timers[AITimerID.BOSS_ADD] = LATE_ADD_FIRST;
      } else {
        ts.p3Clock = 0;
        ts.p3CycleA = -1;
        ts.p3CycleB = -1;
        ts.p3HitA = 0;
        ts.p3HitB = 0;
        // The comb's first pair opens its V around the ship's bearing: the opening warning is a read
        const player0 = ctx.getPlayerPos();
        const aim0 = player0 ? angleTo(transform, player0.x, player0.y) : -HALF_PI;
        ts.p3CombStart = p3CombStartFor(aim0);
        ts.p3AngleA = p3LaneAngle(p3PairFirstLane(ts.p3CombStart, 0));
        ts.p3AngleB = p3LaneAngle(p3PairFirstLane(ts.p3CombStart, 1));
        state.timers[AITimerID.BOSS_ATTACK] = 0.55; // first ring burst
        state.timers[AITimerID.PULSE] = 0.25; // spiral arms
        state.timers[AITimerID.BOSS_ADD] = LATE_ADD_FIRST;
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
          color: phase === 3 ? TELEGRAPH_RED : BOSS_CRIMSON,
          intensity: 1.0,
        });
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.65 });
        ctx.playSound('fx_boss_phase', transform.x);
        if (effect) effect.flash = 1.0;
      }
    } else {
      GameStream.set('BOSS_PHASE', phase);
    }

    // Framing: live silhouette (incl. the phase-3 swell) => highest centre that clears the header
    const maxCenterY = frameBoss(ts, phase, ctx.delta, visual);
    const rim = ts.rimRadius ?? 3.3;

    // Phase II+: two Aegis escorts, once, warped in on opposite flanks just outside the silhouette
    if (phase >= 2 && !state.data.bossPhase2EscortsSpawned) {
      state.data.bossPhase2EscortsSpawned = true;
      const flank = rim * 2.0 + 1.6;
      summon(ctx, EnemyTypes.AEGIS, transform.x - flank, transform.y - 2.0);
      summon(ctx, EnemyTypes.AEGIS, transform.x + flank, transform.y - 2.0);
    }

    // Gate on spawn materialization
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const params = ctx.config.enemies[EnemyTypes.BOSS_OVERLORD]?.params || {};
    // The throne never sits above BOSS_SPAWN_POS (header framing); maxCenterY lowers it further
    const anchorY = Math.min(params.anchorY ?? BOSS_SPAWN_POS.y, BOSS_SPAWN_POS.y);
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

    // Entrance salvo (materialized straight into Phase II/III): same speed, fixed gap, half-step
    // offset => nested evenly spaced circles right after the materialization shockwave.
    const entranceLeft = ts.entranceRings ?? 0;
    if (entranceLeft > 0) {
      const et = (ts.entranceTimer ?? 0) - ctx.delta;
      if (et <= 0) {
        const k = ENTRANCE_RINGS - entranceLeft;
        fireRing(entity, transform, ctx, ENTRANCE_RING_COUNT, k * (Math.PI / ENTRANCE_RING_COUNT), ENTRANCE_SPEED,
          RING_ALTERNATE);
        ts.entranceRings = entranceLeft - 1;
        ts.entranceTimer = ENTRANCE_RING_GAP;
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.3 });
        if (effect) effect.flash = 1.0;
      } else {
        ts.entranceTimer = et;
      }
    }

    // =========================================================================
    // PHASE I — concentric aimed rings from a hovering core
    // =========================================================================
    if (phase === 1) {
      steerHover(state, motion, transform, ctx, BOSS_THRONE_X, anchorY, P1_HOVER_AMP_X, P1_HOVER_AMP_Y,
        P1_HOVER_RATE, P1_MAX_SPEED, px, py, maxCenterY);

      const ringT = (state.timers[AITimerID.BOSS_ATTACK] ?? P1_RING_INTERVAL) - ctx.delta;
      state.timers[AITimerID.BOSS_ATTACK] = ringT;
      const ringProgress = 1 - Math.max(0, Math.min(1, ringT / P1_RING_INTERVAL));
      pushRing(transform.x, transform.y, 3.1, ringProgress, TELEGRAPH_RED, 0.4 + ringProgress * 0.3);

      if (ringT <= 0) {
        state.timers[AITimerID.BOSS_ATTACK] = P1_RING_INTERVAL;
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;
        const aim = player ? angleTo(transform, player.x, player.y) : -HALF_PI;
        if ((idx & 1) === 1) {
          // Aimed ring: a solid wall whose three orbs on the ship's bearing are a destructible gate
          fireRing(entity, transform, ctx, P1_RING_COUNT, aim, P1_RING_SPEED, RING_GATE, aim, P1_GATE_HALF_ANGLE);
        } else {
          // Gap ring: half-step rotated, so the ship's bearing sits between two destructible gate posts
          fireRing(entity, transform, ctx, P1_RING_COUNT, aim + Math.PI / P1_RING_COUNT, P1_RING_SPEED,
            RING_GATE, aim, P1_GATE_HALF_ANGLE);
        }
        // Each breath ripples the floor grid + distortion layer from the core (crimson, light)
        ctx.emitEvent(GameEvents.SHOCKWAVE, {
          x: transform.x,
          y: transform.y,
          radius: P1_BREATH_RADIUS,
          color: BOSS_CRIMSON,
          intensity: P1_BREATH_INTENSITY,
        });
        if (idx === 1) {
          // The first ring is the entrance beat
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.3 });
          if (effect) effect.flash = 1.0;
        } else if (effect) {
          effect.flash = Math.max(effect.flash, 0.35);
        }
      }

      state.timers[AITimerID.BOSS_ADD] = (state.timers[AITimerID.BOSS_ADD] ?? addInterval) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ADD]! <= 0) {
        state.timers[AITimerID.BOSS_ADD] = addInterval;
        if (ctx.getAllEnemies().length < ADD_CAP) {
          // Flanking pair just outside the silhouette (warning rings never sit on the boss body)
          const flank = rim * 2.0 + 1.0;
          summon(ctx, EnemyTypes.DRILLER, transform.x - flank, transform.y - 2.6);
          summon(ctx, EnemyTypes.DRILLER, transform.x + flank, transform.y - 2.6);
        }
      }
      return;
    }

    // Phase II/III: a steady trickle of edge breaches keeps panel pressure (and edge warnings) up
    tickEdgeAdds(state, ctx, phase === 3 ? P3_ADD_INTERVAL : P2_ADD_INTERVAL);
    // =========================================================================
    // PHASE II — counter-rotating double spiral + twin aimed lasers + dash slam
    // =========================================================================
    if (phase === 2) {
      getArenaSafeRect(2.2, SAFE_RECT);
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
          pushLane(transform.x, transform.y, tx, ty, 3.1, TELEGRAPH_RED, 0.55 + progress * 0.45);
          transform.rotation = Math.atan2(ty - transform.y, tx - transform.x);
          return;
        }

        const dx = tx - transform.x;
        const dy = ty - transform.y;
        const dist = Math.hypot(dx, dy);
        const slamTime = (state.timers[AITimerID.BEAM] ?? 0.75) - ctx.delta;
        state.timers[AITimerID.BEAM] = slamTime;
        pushLane(transform.x, transform.y, tx, ty, 2.9, BEAM_FIRE, 0.94);

        if (dist <= 1.2 || slamTime <= 0) {
          motion.vx = 0;
          motion.vy = 0;
          ctx.emitEvent(GameEvents.SHOCKWAVE, {
            x: transform.x,
            y: transform.y,
            radius: 13,
            color: BEAM_FIRE,
            intensity: 0.95,
          });
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.55 });
          ctx.playSound('fx_impact_heavy', transform.x);
          // Impact ring: 12-way, offset half a step from the last ring
          fireRing(entity, transform, ctx, 12, Math.PI / 12, 7.0, RING_ALTERNATE);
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

      // Twin aimed lasers on a lane fixed at wind-up start: locking 0.5s -> locked 0.4s -> firing 0.34s
      if (state.current === AI_STATE.LOCKING || state.current === AI_STATE.LOCKED || state.current === AI_STATE.FIRE_BEAM) {
        motion.vx *= Math.max(0, 1 - ctx.delta * 8);
        motion.vy *= Math.max(0, 1 - ctx.delta * 8);

        const ppx = player ? player.x : 0;
        const ppy = player ? player.y : 0;
        const baseAngle = state.data.lockedAngle ?? angleTo(transform, ppx, ppy);

        if (state.current === AI_STATE.LOCKING) {
          // The warned lane IS the lethal lane: no tracking once the wind-up has started
          const curA = baseAngle;
          const timer = (state.timers[AITimerID.LOCK] ?? P2_TWIN_LOCKING) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          const progress = clamp01(1 - timer / P2_TWIN_LOCKING);
          pushBeam(transform.x, transform.y, curA - P2_TWIN_SPREAD, rim, 0.3, BEAM_WARN, progress, 'locking');
          pushBeam(transform.x, transform.y, curA + P2_TWIN_SPREAD, rim, 0.3, BEAM_WARN, progress, 'locking');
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
          const progress = clamp01(1 - timer / P2_TWIN_LOCKED);
          pushBeam(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, rim, 0.45, BEAM_WARN, progress, 'locked');
          pushBeam(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, rim, 0.45, BEAM_WARN, progress, 'locked');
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
        applyBeamDamage(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, rim, 0.85, BEAM_PLAYER_DAMAGE,
          firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);
        applyBeamDamage(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, rim, 0.85, BEAM_PLAYER_DAMAGE,
          firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);

        const timer = (state.timers[AITimerID.BEAM] ?? P2_TWIN_FIRE) - ctx.delta;
        state.timers[AITimerID.BEAM] = timer;
        const w = 1.35 * (0.65 + Math.max(0.4, timer / P2_TWIN_FIRE) * 0.35);
        pushBeam(transform.x, transform.y, baseAngle - P2_TWIN_SPREAD, rim, w, BEAM_FIRE, 1.0, 'firing');
        pushBeam(transform.x, transform.y, baseAngle + P2_TWIN_SPREAD, rim, w, BEAM_FIRE, 1.0, 'firing');
        if (timer <= 0) {
          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.0;
        }
        return;
      }

      // Cruise in figure-8 between set pieces
      steerFigure8(state, motion, transform, ctx, 1.15, fig8AmpX, fig8AmpY, anchorY, px, py, maxCenterY);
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
          state.data.bossDashTargetX = Math.max(SAFE_RECT.left, Math.min(SAFE_RECT.right, ppx));
          state.data.bossDashTargetY = Math.max(SAFE_RECT.bottom, Math.min(SAFE_RECT.top, ppy));
          state.timers[AITimerID.LOCK] = dashTelegraph;
          state.timers[AITimerID.BEAM] = 0.75;
          ctx.playSound('fx_railgun_charge', transform.x);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE III — SYSTEM_MELTDOWN: staggered beam pairs on a sweeping comb.
    // Pair A: telegraph [0, 0.9) -> fire [0.9, 1.8) -> repeat. Pair B runs 0.9s behind A. Each pair
    // is a V of two lanes 63 deg apart, fixed for its whole cycle (no rotation); the next pair's
    // lanes interleave between the firing ones and the comb ping-pongs across the lower arena, so
    // every still of a firing pair also shows the next pair's warned lanes beside it.
    // =========================================================================
    steerHover(state, motion, transform, ctx, BOSS_THRONE_X, anchorY, 1.2, 0.4, 0.35, P3_MAX_SPEED, px, py,
      maxCenterY);

    const clock = (ts.p3Clock ?? 0) + ctx.delta;
    ts.p3Clock = clock;
    const combStart = ts.p3CombStart ?? 0;

    // Pair stages + lane assignment at the start of each pair's cycle
    const a = p3PairStage(clock, 0, P3_PAIR_A);
    const stageA = a.stage;
    if (a.cycle !== (ts.p3CycleA ?? -1)) {
      if ((ts.p3CycleA ?? -1) >= 0) ctx.playSound('fx_railgun_charge', transform.x);
      ts.p3AngleA = p3LaneAngle(p3PairFirstLane(combStart, 2 * Math.max(0, a.cycle)));
      ts.p3CycleA = a.cycle;
      ts.p3HitA = 0;
    }
    const b = p3PairStage(clock, 1, P3_PAIR_B);
    const stageB = b.stage;
    if (b.cycle >= 0 && b.cycle !== (ts.p3CycleB ?? -1)) {
      ts.p3AngleB = p3LaneAngle(p3PairFirstLane(combStart, 2 * b.cycle + 1));
      ts.p3CycleB = b.cycle;
      ts.p3HitB = 0;
      ctx.playSound('fx_railgun_charge', transform.x);
    }
    const angleA = ts.p3AngleA ?? 0;
    const angleB = ts.p3AngleB ?? 0;
    // Bearing of the firing pair's V (between its two lanes)
    const firingAngle =
      (stageA === P3_PAIR_FIRING ? angleA : stageB === P3_PAIR_FIRING ? angleB : angleA) + P3_LANE_STEP;
    state.data.lockedAngle = firingAngle;

    // Alternating ring bursts (+ meltdown shockwave pulse on each burst), offset between the lanes.
    // Rings alternate solid / destructible orbs: both bullet kinds in every still.
    state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? P3_RING_INTERVAL) - ctx.delta;
    if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
      state.timers[AITimerID.BOSS_ATTACK] = P3_RING_INTERVAL;
      const idx = (state.data.bossPatternIndex ?? 0) + 1;
      state.data.bossPatternIndex = idx;
      const offset = firingAngle + ((idx & 1) === 0 ? 0 : Math.PI / P3_RING_COUNT);
      fireRing(entity, transform, ctx, P3_RING_COUNT, offset, P3_RING_SPEED, RING_ALTERNATE);
      ctx.emitEvent(GameEvents.SHOCKWAVE, {
        x: transform.x,
        y: transform.y,
        radius: 12,
        color: TELEGRAPH_RED,
        intensity: 0.8,
      });
      ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.25 });
    }

    // Spiral arms on the diagonals around the firing V; volleys alternate solid / destructible
    state.timers[AITimerID.PULSE] = (state.timers[AITimerID.PULSE] ?? P3_ARM_INTERVAL) - ctx.delta;
    if (state.timers[AITimerID.PULSE]! <= 0) {
      state.timers[AITimerID.PULSE] = P3_ARM_INTERVAL;
      const armVolley = (ts.armVolley ?? 0) + 1;
      ts.armVolley = armVolley;
      const solid = (armVolley & 1) === 0;
      for (let k = 0; k < 4; k++) {
        fireOrb(entity, transform, ctx, firingAngle + Math.PI * 0.25 + k * HALF_PI, P3_ARM_SPEED, solid);
      }
    }

    // Pulsing meltdown warning ring around the core
    pushRing(transform.x, transform.y, 3.3, (ctx.time * 1.6) % 1, TELEGRAPH_RED, 0.58);

    const anyFiring = stageA === P3_PAIR_FIRING || stageB === P3_PAIR_FIRING;
    state.current = anyFiring ? AI_STATE.FIRE_BEAM : AI_STATE.LOCKED;

    renderMeltdownPair(transform, ctx, effect, stageA, a.within, angleA, rim, ts, 'p3HitA');
    renderMeltdownPair(transform, ctx, effect, stageB, b.within, angleB, rim, ts, 'p3HitB');
  },
};

/** One Phase III pair: a V of two rim-emitted lanes, `angle` and `angle + P3_PAIR_SPREAD`. */
const renderMeltdownPair = (
  transform: TransformData, ctx: AIContext, effect: RenderEffect | undefined,
  stage: number, within: number, angle: number, rim: number, ts: Record<string, number>,
  hitKey: 'p3HitA' | 'p3HitB'
) => {
  if (stage === P3_PAIR_OFF) return;
  if (stage === P3_PAIR_LOCKING) {
    const progress = clamp01(within / P3_LOCKING);
    pushBeam(transform.x, transform.y, angle, rim, 0.28, BEAM_WARN, progress, 'locking');
    pushBeam(transform.x, transform.y, angle + P3_PAIR_SPREAD, rim, 0.28, BEAM_WARN, progress, 'locking');
    return;
  }
  if (stage === P3_PAIR_LOCKED) {
    if (effect && within - P3_LOCKING < 0.02) effect.flash = Math.max(effect.flash, 0.6);
    const progress = clamp01((within - P3_LOCKING) / P3_LOCKED);
    pushBeam(transform.x, transform.y, angle, rim, 0.45, BEAM_WARN, progress, 'locked');
    pushBeam(transform.x, transform.y, angle + P3_PAIR_SPREAD, rim, 0.45, BEAM_WARN, progress, 'locked');
    return;
  }
  // FIRING: player damage every tick (i-frames gate repeats), panels once per volley
  const firstTick = (ts[hitKey] ?? 0) === 0;
  if (firstTick) {
    ts[hitKey] = 1;
    ctx.playSound('fx_railgun_fire', transform.x);
    ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.5 });
  }
  const frac = Math.max(0, 1 - (within - P3_TELEGRAPH) / P3_FIRING);
  const w = 1.3 * (0.78 + frac * 0.22);
  for (let k = 0; k < 2; k++) {
    const ang = angle + k * P3_PAIR_SPREAD;
    applyBeamDamage(transform.x, transform.y, ang, rim, P3_BEAM_HALF_WIDTH, BEAM_PLAYER_DAMAGE,
      firstTick ? BEAM_PANEL_DAMAGE : 0, ctx);
    pushBeam(transform.x, transform.y, ang, rim, w, BEAM_FIRE, 1.0, 'firing');
  }
};
