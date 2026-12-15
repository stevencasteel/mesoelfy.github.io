import { Entity } from '@/engine/ecs/Entity';
import { EnemyLogic, AIContext } from './types';
import { SpawnPhase } from '@/engine/ai/nodes/logic';
import { NodeState } from '@/engine/ai/behavior/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { AITimerID } from '@/engine/ai/AITimerID';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { PALETTE } from '@/engine/config/Palette';
import { TelegraphBuffer, TetherTelegraph, RingTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { ViewportHelper } from '@/engine/math/ViewportHelper';

const spawnPhase = new SpawnPhase();

interface TetherCandidate {
  entity: Entity;
  state: AIStateData;
  x: number;
  y: number;
  distSq: number;
}

const candidatePool: TetherCandidate[] = [];
const tetherPool: TetherTelegraph[] = [];
const shieldRingPool: RingTelegraph[] = [];
let poolTick = -1;
let poolCursor = 0;

/**
 * Readability caps (Round 2: stacked bubbles + link chains clumped into unreadable blobs):
 * each Aegis shields at most two allies, an ally is linked to one Aegis at a time, and Aegis
 * keep their distance from one another.
 */
const MAX_SHIELD_LINKS = 2;
const AEGIS_SPACING = 7.5;
const AEGIS_SPACING_SQ = AEGIS_SPACING * AEGIS_SPACING;

/** Index of a free (tether, shield ring) pair for this tick; the pools only grow to the peak. */
const nextLink = (time: number): number => {
  if (time !== poolTick) {
    poolTick = time;
    poolCursor = 0;
  }
  if (poolCursor >= tetherPool.length) {
    tetherPool.push({ x1: 0, y1: 0, x2: 0, y2: 0, color: PALETTE.COBALT.LIGHT, opacity: 0 });
    shieldRingPool.push({ x: 0, y: 0, radius: 0, progress: 0, color: PALETTE.COBALT.LIGHT, opacity: 0 });
  }
  return poolCursor++;
};

const isLinkedElsewhere = (allyState: AIStateData, selfId: number, ctx: AIContext): boolean => {
  const src = allyState.data.tetherSourceId;
  if (src === undefined || src === selfId) return false;
  const source = ctx.getEntity(src);
  if (!source || !source.active) return false;
  return source.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.AEGIS;
};

export const AegisLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    if (!transform || !motion || !state) return;

    const params = ctx.config.enemies[EnemyTypes.AEGIS]?.params || {};
    const orbitMin = params.orbitMinDist ?? 6.5;
    const orbitMax = params.orbitMaxDist ?? 9.0;
    const orbitMid = (orbitMin + orbitMax) * 0.5;
    const orbitSpeed = params.orbitSpeed ?? 5.5;
    const tetherRange = params.tetherRange ?? 9.0;
    const tetherRangeSq = tetherRange * tetherRange;
    const maxTethers = Math.min(MAX_SHIELD_LINKS, params.maxTethers ?? MAX_SHIELD_LINKS);
    const shieldAmount = params.shieldAmount ?? 3;
    const spinSpeed = params.spinSpeed ?? 2.4;

    state.current = AI_STATE.ORBIT;
    if (visual) {
      visual.rotation += spinSpeed * ctx.delta;
    }

    // 1. Orbit 6.5-9.0u around player
    const player = ctx.getPlayerPos();
    const px = player ? player.x : 0;
    const py = player ? player.y : 0;

    const dx = transform.x - px;
    const dy = transform.y - py;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 0.001 ? dx / dist : 1;
    const ny = dist > 0.001 ? dy / dist : 0;

    let radial = 0;
    if (dist < orbitMin) {
      radial = 1.0;
    } else if (dist > orbitMax) {
      radial = -1.0;
    } else {
      radial = (orbitMid - dist) * 0.35;
    }

    const orbitDir = ((entity.id as number) % 2 === 0) ? 1 : -1;
    const tx = -ny * orbitDir;
    const ty = nx * orbitDir;

    let steerX = nx * radial + tx * 0.9;
    let steerY = ny * radial + ty * 0.9;

    // Spread out: shield bearers repel each other so bubbles + links never stack into one blob
    const allies = ctx.getAllEnemies();
    for (let i = 0; i < allies.length; i++) {
      const other = allies[i];
      if (other === entity || !other.active) continue;
      if (other.getComponent<IdentityData>(ComponentType.Identity)?.variant !== EnemyTypes.AEGIS) continue;
      const ot = other.getComponent<TransformData>(ComponentType.Transform);
      if (!ot) continue;
      const sx = transform.x - ot.x;
      const sy = transform.y - ot.y;
      const dSq = sx * sx + sy * sy;
      if (dSq >= AEGIS_SPACING_SQ) continue;
      const d = Math.sqrt(dSq) || 0.001;
      const push = (1 - d / AEGIS_SPACING) * 2.2;
      steerX += (sx / d) * push;
      steerY += (sy / d) * push;
    }

    // Gentle arena bounds containment so Aegis remains reachable
    const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 - 1.4 : 14.5;
    const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 - 1.2 : 7.8;
    if (transform.x < -halfW) steerX += 1.4;
    else if (transform.x > halfW) steerX -= 1.4;
    if (transform.y < -halfH) steerY += 1.4;
    else if (transform.y > halfH) steerY -= 1.4;

    const steerLen = Math.hypot(steerX, steerY) || 1;
    const desiredVx = (steerX / steerLen) * orbitSpeed;
    const desiredVy = (steerY / steerLen) * orbitSpeed;
    const blend = Math.min(1, ctx.delta * 4.5);
    motion.vx += (desiredVx - motion.vx) * blend;
    motion.vy += (desiredVy - motion.vy) * blend;
    transform.rotation = Math.atan2(py - transform.y, px - transform.x);

    // 2. Periodic shield recharge tick
    if (state.timers[AITimerID.TETHER] === undefined) {
      state.timers[AITimerID.TETHER] = 2.8;
    }
    state.timers[AITimerID.TETHER]! -= ctx.delta;
    const refreshShields = state.timers[AITimerID.TETHER]! <= 0;
    if (refreshShields) {
      state.timers[AITimerID.TETHER] = 2.8;
    }

    // 3. Find up to 4 nearby allies within 9.0u
    candidatePool.length = 0;
    const enemies = ctx.getAllEnemies();
    for (let i = 0; i < enemies.length; i++) {
      const ally = enemies[i];
      if (!ally.active || ally.id === entity.id) continue;

      const allyId = ally.getComponent<IdentityData>(ComponentType.Identity);
      if (!allyId || allyId.variant === EnemyTypes.AEGIS) continue;

      const allyState = ally.getComponent<AIStateData>(ComponentType.State);
      if (!allyState || allyState.current === AI_STATE.SPAWN) continue;
      if (isLinkedElsewhere(allyState, entity.id as number, ctx)) continue;

      const allyT = ally.getComponent<TransformData>(ComponentType.Transform);
      if (!allyT) continue;

      const adx = allyT.x - transform.x;
      const ady = allyT.y - transform.y;
      const distSq = adx * adx + ady * ady;
      if (distSq <= tetherRangeSq) {
        candidatePool.push({ entity: ally, state: allyState, x: allyT.x, y: allyT.y, distSq });
      }
    }

    candidatePool.sort((a, b) => a.distSq - b.distSq);
    const chosenCount = Math.min(maxTethers, candidatePool.length);

    const newTetheredIds: number[] = state.data.tetheredScratch ?? [];
    state.data.tetheredScratch = state.data.tetheredIds;
    newTetheredIds.length = 0;

    for (let i = 0; i < chosenCount; i++) {
      const c = candidatePool[i];
      const allyIdNum = c.entity.id as number;
      newTetheredIds.push(allyIdNum);

      const isNewLink = c.state.data.tetherSourceId !== entity.id;
      c.state.data.tetherSourceId = entity.id as number;
      if (isNewLink || c.state.data.shieldHP === undefined || refreshShields) {
        c.state.data.shieldHP = Math.max(c.state.data.shieldHP ?? 0, shieldAmount);
      }

      const li = nextLink(ctx.time);
      const tether = tetherPool[li];
      tether.x1 = transform.x;
      tether.y1 = transform.y;
      tether.x2 = c.x;
      tether.y2 = c.y;
      tether.opacity = 0.95;
      TelegraphBuffer.pushTether(tether);

      const ring = shieldRingPool[li];
      ring.x = c.x;
      ring.y = c.y;
      ring.radius = 0.95;
      ring.progress = 0.5 + 0.45 * Math.sin(ctx.time * 4.5 + i);
      ring.opacity = 0.78;
      TelegraphBuffer.pushRing(ring);
    }

    // Release allies that moved out of tether range
    const prevIds = state.data.tetheredIds;
    if (prevIds && prevIds.length > 0) {
      for (let i = 0; i < prevIds.length; i++) {
        const prevId = prevIds[i];
        if (newTetheredIds.includes(prevId)) continue;
        const oldAlly = ctx.getEntity(prevId);
        if (!oldAlly || !oldAlly.active) continue;
        const oldState = oldAlly.getComponent<AIStateData>(ComponentType.State);
        if (oldState && oldState.data.tetherSourceId === entity.id) {
          oldState.data.tetherSourceId = undefined;
          oldState.data.shieldHP = 0;
        }
      }
    }

    state.data.tetheredIds = newTetheredIds;
  },
};
