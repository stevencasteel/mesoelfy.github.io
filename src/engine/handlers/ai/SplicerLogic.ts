import { Entity } from '@/engine/ecs/Entity';
import { EnemyLogic, AIContext } from './types';
import { SpawnPhase } from '@/engine/ai/nodes/logic';
import { NodeState } from '@/engine/ai/behavior/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { AITimerID } from '@/engine/ai/AITimerID';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEvents } from '@/engine/signals/GameEvents';
import { TelegraphBuffer, BeamTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { ViewportHelper, WorldRect } from '@/engine/math/ViewportHelper';

const spawnPhase = new SpawnPhase();

// Beam colours follow the shared warning language (renderer also enforces it by phase):
// telegraphs = white outline (+ red countdown sweep), lethal = white core + red-orange falloff.
const BEAM_WARN = '#FFFFFF';
const BEAM_FIRE = '#FF5A1F';
/**
 * Beam emitter: the lance's needle tip (spire tip at 1.41 model units x 1.35 render scale). Beams
 * are pushed from here outward, never through the splicer's own body.
 */
export const SPLICER_NOSE = 1.9;

/**
 * Attack token: splicers take turns. No two lock-ons start within this window, so a pack of
 * splicers reads as a cadence of individual telegraphed shots, not a wall of simultaneous beams.
 */
const LOCK_STAGGER_SECONDS = 1.15;
/** Lock skew range (rad): the frozen corridor lands near, not exactly on, the ship it tracked. */
/** The lethal corridor ('locked', exact lane) is always on screen at least this long before firing. */
const MIN_LOCKED_SECONDS = 0.6;

// Zero-allocation beam pool (reset per fixed tick; one beam per splicer per tick)
const beamPool: BeamTelegraph[] = [];
let beamPoolTick = -1;
let beamPoolCursor = 0;
const pushSplicerBeam = (
  time: number, x1: number, y1: number, x2: number, y2: number, width: number, color: string,
  opacity: number, phase: BeamTelegraph['phase']
) => {
  if (time !== beamPoolTick) {
    beamPoolTick = time;
    beamPoolCursor = 0;
  }
  if (beamPoolCursor >= beamPool.length) {
    beamPool.push({ x1: 0, y1: 0, x2: 0, y2: 0, width: 0, color, opacity: 0, phase });
  }
  const b = beamPool[beamPoolCursor++];
  b.x1 = x1;
  b.y1 = y1;
  b.x2 = x2;
  b.y2 = y2;
  b.width = width;
  b.color = color;
  b.opacity = opacity;
  b.phase = phase;
  TelegraphBuffer.pushBeam(b);
};

const LOCK_SKEW_MIN = 0.045;
const LOCK_SKEW_RANGE = 0.06;
let lastLockStartTime = -Infinity;

export const pointToSegmentDist = (
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number => {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
};

export const segmentIntersectsRect = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: WorldRect
): boolean => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-6) {
    if (x1 < rect.left || x1 > rect.right) return false;
  } else {
    let t1 = (rect.left - x1) / dx;
    let t2 = (rect.right - x1) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-6) {
    if (y1 < rect.bottom || y1 > rect.top) return false;
  } else {
    let t1 = (rect.bottom - y1) / dy;
    let t2 = (rect.top - y1) / dy;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin && tMax >= 0 && tMin <= 1;
};

const normalizeAngleDiff = (diff: number): number => {
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
};

export const SplicerLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect);
    if (!transform || !motion || !state) return;

    const params = ctx.config.enemies[EnemyTypes.SPLICER]?.params || {};
    const anchorMin = params.anchorMinDist ?? 10.0;
    const anchorMax = params.anchorMaxDist ?? 13.0;
    const moveSpeed = params.moveSpeed ?? 7.5;
    const lockDuration = params.lockDuration ?? 0.55;
    const lockedDuration = Math.max(MIN_LOCKED_SECONDS, params.lockedDuration ?? MIN_LOCKED_SECONDS);
    const beamDuration = params.beamDuration ?? 0.36;
    const cooldownDuration = params.cooldownDuration ?? 0.72;
    const beamLength = params.beamLength ?? 42.0;
    const playerDamage = params.playerDamage ?? 3;
    const panelDamage = params.panelDamage ?? 5;
    const firstLockDelay = params.firstLockDelay ?? 0.6;
    const repositionMin = params.repositionMin ?? 1.0;
    const repositionJitter = params.repositionJitter ?? 0.6;

    const player = ctx.getPlayerPos();
    const px = player ? player.x : 0;
    const py = player ? player.y : 0;

    const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 - 1.5 : 14.5;
    const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 - 1.2 : 7.8;

    switch (state.current) {
      case AI_STATE.LOCKING: {
        motion.vx *= Math.max(0, 1 - ctx.delta * 10);
        motion.vy *= Math.max(0, 1 - ctx.delta * 10);

        const desired = Math.atan2(py - transform.y, px - transform.x);
        const curAngle = state.data.lockedAngle ?? desired;
        const diff = normalizeAngleDiff(desired - curAngle);
        const nextAngle = curAngle + diff * Math.min(1, ctx.delta * 3.2);
        state.data.lockedAngle = nextAngle;
        transform.rotation = nextAngle;

        if (visual) visual.rotation += ctx.delta * 6.0;

        const timer = (state.timers[AITimerID.LOCK] ?? lockDuration) - ctx.delta;
        state.timers[AITimerID.LOCK] = timer;
        // Contract: 'locking'/'locked' opacity = 0 -> 1 progress through the phase (countdown sweep)
        const progress = Math.max(0, Math.min(1, 1 - timer / lockDuration));

        const cosL = Math.cos(nextAngle);
        const sinL = Math.sin(nextAngle);
        const nx = transform.x + cosL * SPLICER_NOSE;
        const ny = transform.y + sinL * SPLICER_NOSE;

        pushSplicerBeam(
          ctx.time, nx, ny, nx + cosL * beamLength, ny + sinL * beamLength, 0.38, BEAM_WARN,
          progress, 'locking'
        );

        // Post-hit mercy: keep tracking (early-warning line stays up) but never commit a lethal
        // corridor while the ship is recovering
        if (timer <= 0 && ctx.mercy <= 0) {
          state.current = AI_STATE.LOCKED;
          state.timers[AITimerID.LOCK] = lockedDuration;
          // The tracking jitters as it freezes: the locked corridor (which is what the telegraph
          // shows and what fires) ends up slightly off the tracked ship - a parked ship is
          // clipped some of the time, a moving one is rarely hit at all.
          const skew = LOCK_SKEW_MIN + Math.random() * LOCK_SKEW_RANGE;
          state.data.lockedAngle = nextAngle + (Math.random() < 0.5 ? -skew : skew);
          if (effect) effect.flash = 0.65;
        }
        break;
      }

      case AI_STATE.LOCKED: {
        motion.vx *= Math.max(0, 1 - ctx.delta * 12);
        motion.vy *= Math.max(0, 1 - ctx.delta * 12);

        // Angle frozen so player can read the corridor and dodge
        const angle = state.data.lockedAngle ?? transform.rotation;
        transform.rotation = angle;
        if (visual) visual.rotation += ctx.delta * 14.0;

        const timer = (state.timers[AITimerID.LOCK] ?? lockedDuration) - ctx.delta;
        state.timers[AITimerID.LOCK] = timer;
        const progress = Math.max(0, Math.min(1, 1 - timer / lockedDuration));

        const cosL = Math.cos(angle);
        const sinL = Math.sin(angle);
        const nx = transform.x + cosL * SPLICER_NOSE;
        const ny = transform.y + sinL * SPLICER_NOSE;

        pushSplicerBeam(
          ctx.time, nx, ny, nx + cosL * beamLength, ny + sinL * beamLength, 0.68, BEAM_WARN,
          progress, 'locked'
        );

        if (timer <= 0) {
          state.current = AI_STATE.FIRE_BEAM;
          state.timers[AITimerID.BEAM] = beamDuration;
          state.data.beamHitDone = false;
        }
        break;
      }

      case AI_STATE.FIRE_BEAM: {
        const angle = state.data.lockedAngle ?? transform.rotation;
        transform.rotation = angle;

        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const nx = transform.x + cosA * SPLICER_NOSE;
        const ny = transform.y + sinA * SPLICER_NOSE;
        const x2 = nx + cosA * beamLength;
        const y2 = ny + sinA * beamLength;

        if (!state.data.beamHitDone) {
          state.data.beamHitDone = true;

          // Recoil & trauma
          motion.vx = -cosA * 9.5;
          motion.vy = -sinA * 9.5;
          ctx.playSound('fx_railgun_fire', transform.x);
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.38 });
          ctx.spawnFX('IMPACT_RED', nx, ny, angle);
          if (effect) effect.flash = 1.0;

          // Damage player if inside beam corridor
          if (player) {
            const pDist = pointToSegmentDist(px, py, nx, ny, x2, y2);
            if (pDist <= 0.85) {
              ctx.damagePlayer(playerDamage);
            }
          }

          // Damage all intersected live panels
          const panels = ctx.getAllPanelRects();
          for (let i = 0; i < panels.length; i++) {
            const panel = panels[i];
            if (panel.isDestroyed) continue;
            if (segmentIntersectsRect(nx, ny, x2, y2, panel)) {
              ctx.damagePanel(panel.id as PanelId, panelDamage, {
                source: { x: nx, y: ny },
              });
            }
          }
        }

        motion.vx *= Math.max(0, 1 - ctx.delta * 6);
        motion.vy *= Math.max(0, 1 - ctx.delta * 6);

        const timer = (state.timers[AITimerID.BEAM] ?? beamDuration) - ctx.delta;
        state.timers[AITimerID.BEAM] = timer;
        const beamFrac = Math.max(0.35, timer / beamDuration);

        pushSplicerBeam(
          ctx.time, nx, ny, x2, y2, 1.32 * (0.6 + beamFrac * 0.4), BEAM_FIRE,
          1.0, 'firing'
        );

        if (timer <= 0) {
          state.current = AI_STATE.COOLDOWN;
          state.timers[AITimerID.COOLDOWN] = cooldownDuration;
        }
        break;
      }

      case AI_STATE.COOLDOWN: {
        motion.vx *= Math.max(0, 1 - ctx.delta * 4.5);
        motion.vy *= Math.max(0, 1 - ctx.delta * 4.5);

        const desired = Math.atan2(py - transform.y, px - transform.x);
        transform.rotation += normalizeAngleDiff(desired - transform.rotation) * Math.min(1, ctx.delta * 3.0);
        if (visual) visual.rotation += ctx.delta * 2.0;

        const timer = (state.timers[AITimerID.COOLDOWN] ?? cooldownDuration) - ctx.delta;
        state.timers[AITimerID.COOLDOWN] = timer;
        if (timer <= 0) {
          state.current = AI_STATE.ACTIVE;
          // Reposition window before the next lock: splicers strafe around the player instead of
          // camping the spot they last fired from (deterministic per-entity jitter, 1.0-1.6s)
          state.timers[AITimerID.WAIT] = repositionMin + (((entity.id as number) * 0.37) % 1) * repositionJitter;
        }
        break;
      }

      case AI_STATE.ACTIVE:
      default: {
        // Engage: close into the anchor band (anchorMin..anchorMax from the player) while orbiting,
        // then lock once the reposition window has elapsed.
        const dx = transform.x - px;
        const dy = transform.y - py;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 0.001 ? dx / dist : 1;
        const ny = dist > 0.001 ? dy / dist : 0;

        const waitTimer = (state.timers[AITimerID.WAIT] ?? firstLockDelay) - ctx.delta;
        state.timers[AITimerID.WAIT] = waitTimer;

        const atEdgeX = Math.abs(transform.x) >= halfW - 0.6;
        const atEdgeY = Math.abs(transform.y) >= halfH - 0.6;
        const inBand = dist >= anchorMin && dist <= anchorMax;
        const pinnedAtPerimeter = dist < anchorMin && (atEdgeX || atEdgeY);
        // Never stall forever: if the band is unreachable, fire anyway after a grace period
        const overdue = waitTimer <= -0.9;

        // Sim time restarts with a fresh engine: never let a stale token block the new run
        if (ctx.time < lastLockStartTime) lastLockStartTime = -Infinity;
        // Attack token: lock-ons are staggered. (Post-hit mercy is enforced at LOCKING -> LOCKED:
        // a splicer may start its early-warning track, but cannot commit a corridor during mercy.)
        const tokenFree = ctx.time - lastLockStartTime >= LOCK_STAGGER_SECONDS;

        if (waitTimer <= 0 && tokenFree && (inBand || pinnedAtPerimeter || overdue)) {
          lastLockStartTime = ctx.time;
          motion.vx *= 0.5;
          motion.vy *= 0.5;
          state.current = AI_STATE.LOCKING;
          state.timers[AITimerID.LOCK] = lockDuration;
          state.data.lockedAngle = Math.atan2(py - transform.y, px - transform.x);
          state.data.beamHitDone = false;
          ctx.playSound('fx_railgun_charge', transform.x);
          break;
        }

        const radial = dist < anchorMin ? 1.0 : dist > anchorMax ? -1.0 : 0.0;
        const strafeDir = ((entity.id as number) % 2 === 0) ? 1 : -1;
        let steerX = nx * radial - ny * 0.9 * strafeDir;
        let steerY = ny * radial + nx * 0.9 * strafeDir;

        if (transform.x < -halfW) steerX = Math.max(steerX, 1.0);
        else if (transform.x > halfW) steerX = Math.min(steerX, -1.0);
        if (transform.y < -halfH) steerY = Math.max(steerY, 1.0);
        else if (transform.y > halfH) steerY = Math.min(steerY, -1.0);

        const len = Math.hypot(steerX, steerY) || 1;
        const blend = Math.min(1, ctx.delta * 5.0);
        motion.vx += ((steerX / len) * moveSpeed - motion.vx) * blend;
        motion.vy += ((steerY / len) * moveSpeed - motion.vy) * blend;
        transform.rotation = Math.atan2(py - transform.y, px - transform.x);
        if (visual) visual.rotation += ctx.delta * 2.5;
        break;
      }
    }
  },
};
