import { Entity } from '@/engine/ecs/Entity';
import { EnemyLogic, AIContext, PanelRectInfo } from './types';
import { SpawnPhase } from '@/engine/ai/nodes/logic';
import { NodeState } from '@/engine/ai/behavior/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { TargetData } from '@/engine/ecs/components/TargetData';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { AITimerID } from '@/engine/ai/AITimerID';
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { PALETTE } from '@/engine/config/Palette';
import { TelegraphBuffer, TetherTelegraph, RingTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { getNearestPointOnRect } from '@/engine/math/GeometryUtils';
import { ViewportHelper } from '@/engine/math/ViewportHelper';

const spawnPhase = new SpawnPhase();

/** Contract: hijack-drain tethers are NON-lethal data links, always amber. */
/**
 * Hijack drain colour (tether + siphon ring): amber/orange #FF9F1A. Kept identical to
 * PALETTE.HIJACK.AMBER, which the telegraph renderer keys the drain-socket style on.
 */
export const HIJACK_AMBER: string = PALETTE.HIJACK.AMBER;

const hijackKey = (id: string): StreamKey =>
  `PANEL_HIJACKED_${id.toUpperCase()}` as StreamKey;

/**
 * A latched leech hovers this far off the panel's nearest edge, so its drain link is a visible
 * leech -> panel-edge connection that ends exactly ON the hijacked panel's border.
 */
export const LEECH_STANDOFF = 2.0;
const LATCH_RANGE = LEECH_STANDOFF + 0.6;

// Zero-allocation link pools (reset per fixed tick; one tether + one siphon ring per leech)
const tetherPool: TetherTelegraph[] = [];
const siphonPool: RingTelegraph[] = [];
let poolTick = -1;
let poolCursor = 0;
const nextLink = (time: number): number => {
  if (time !== poolTick) {
    poolTick = time;
    poolCursor = 0;
  }
  if (poolCursor >= tetherPool.length) {
    tetherPool.push({ x1: 0, y1: 0, x2: 0, y2: 0, color: HIJACK_AMBER, opacity: 0 });
    siphonPool.push({ x: 0, y: 0, radius: 1.05, progress: 0, color: HIJACK_AMBER, opacity: 0.78 });
  }
  return poolCursor++;
};

const EDGE_NX = [-1, 1, 0, 0] as const;
const EDGE_NY = [0, 0, 1, -1] as const;
/** Keep the hover point off the panel corners so the link reads as "into this edge". */
const EDGE_CORNER_INSET = 0.7;
const hoverOut = { x: 0, y: 0 };

const insideOtherPanel = (x: number, y: number, self: PanelRectInfo, panels: PanelRectInfo[]) => {
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    if (p === self || p.id === self.id || p.isDestroyed || p.width <= 0) continue;
    if (x > p.left - 0.4 && x < p.right + 0.4 && y > p.bottom - 0.4 && y < p.top + 0.4) return true;
  }
  return false;
};

/**
 * Hover point for a latched leech: LEECH_STANDOFF off the nearest panel edge whose hover point is
 * exposed (on screen, clear of the HUD bars and not over a neighbouring panel), so the drain link
 * unambiguously runs into the panel it hijacks. Written into `hoverOut`.
 */
const pickHoverPoint = (x: number, y: number, panel: PanelRectInfo, panels: PanelRectInfo[]) => {
  const hw = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 - 0.9 : 15;
  const hh = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 - 1.5 : 7.5;
  let best = -1;
  let bestD = Infinity;
  const spanX0 = Math.min(panel.left + EDGE_CORNER_INSET, panel.x);
  const spanX1 = Math.max(panel.right - EDGE_CORNER_INSET, panel.x);
  const spanY0 = Math.min(panel.bottom + EDGE_CORNER_INSET, panel.y);
  const spanY1 = Math.max(panel.top - EDGE_CORNER_INSET, panel.y);
  for (let e = 0; e < 4; e++) {
    const ex = e === 0 ? panel.left : e === 1 ? panel.right : Math.max(spanX0, Math.min(spanX1, x));
    const ey = e === 2 ? panel.top : e === 3 ? panel.bottom : Math.max(spanY0, Math.min(spanY1, y));
    const hx = ex + EDGE_NX[e] * LEECH_STANDOFF;
    const hy = ey + EDGE_NY[e] * LEECH_STANDOFF;
    if (Math.abs(hx) > hw || Math.abs(hy) > hh) continue;
    if (insideOtherPanel(hx, hy, panel, panels)) continue;
    const d = Math.hypot(x - ex, y - ey);
    if (d < bestD) {
      bestD = d;
      best = e;
      hoverOut.x = hx;
      hoverOut.y = hy;
    }
  }
  if (best < 0) {
    // Boxed in: hover off the nearest edge, clamped on screen (shorter, still visible link)
    const anchor = getNearestPointOnRect(x, y, panel);
    hoverOut.x = Math.max(-hw, Math.min(hw, anchor.x + Math.cos(anchor.angle) * LEECH_STANDOFF));
    hoverOut.y = Math.max(-hh, Math.min(hh, anchor.y + Math.sin(anchor.angle) * LEECH_STANDOFF));
  }
  return hoverOut;
};

/** Amber drain link from the leech to the nearest point on the panel's rect edge. */
const pushDrainLink = (
  ctx: AIContext, x: number, y: number, panel: PanelRectInfo, opacity: number, withSiphonRing: boolean
) => {
  const edge = getNearestPointOnRect(x, y, panel);
  const li = nextLink(ctx.time);
  const tether = tetherPool[li];
  tether.x1 = x;
  tether.y1 = y;
  tether.x2 = edge.x;
  tether.y2 = edge.y;
  tether.color = HIJACK_AMBER;
  tether.opacity = opacity;
  TelegraphBuffer.pushTether(tether);
  if (withSiphonRing) {
    const ring = siphonPool[li];
    ring.x = x;
    ring.y = y;
    ring.progress = (ctx.time * 1.4) % 1;
    TelegraphBuffer.pushRing(ring);
  }
};

/** HP points a panel must lead by to be worth one extra world unit of flight. */
const PANEL_DISTANCE_WEIGHT = 1.5;

/**
 * Healthiest un-hijacked panel, with distance as the tie-breaker (a raid that warps in beside a
 * panel latches onto THAT panel instead of crossing the arena to an equally healthy one).
 */
export const pickLeechPanel = (panels: PanelRectInfo[], x: number, y: number): PanelRectInfo | null => {
  let bestUnhijacked: PanelRectInfo | null = null;
  let bestUnhijackedScore = -Infinity;
  let bestFallback: PanelRectInfo | null = null;
  let bestFallbackScore = -Infinity;

  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    if (p.isDestroyed) continue;
    const edge = getNearestPointOnRect(x, y, p);
    const score = (p.health ?? 0) - Math.hypot(edge.x - x, edge.y - y) * PANEL_DISTANCE_WEIGHT;
    const isHijacked = GameStream.get(hijackKey(p.id)) > 0;
    if (!isHijacked && score > bestUnhijackedScore) {
      bestUnhijackedScore = score;
      bestUnhijacked = p;
    }
    if (score > bestFallbackScore) {
      bestFallbackScore = score;
      bestFallback = p;
    }
  }
  return bestUnhijacked ?? bestFallback;
};

const fireFourWayPulse = (
  entity: Entity,
  transform: TransformData,
  state: AIStateData,
  ctx: AIContext,
  speed: number
) => {
  const baseAngle = state.data.weavePhase ?? 0;
  state.data.weavePhase = baseAngle + Math.PI * 0.25;

  for (let i = 0; i < 4; i++) {
    const angle = baseAngle + i * (Math.PI * 0.5);
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    ctx.spawnProjectile(
      transform.x + dirX * 0.55,
      transform.y + dirY * 0.55,
      dirX * speed,
      dirY * speed,
      2,
      WeaponIDs.LEECH_PULSE,
      entity.id as number
    );
  }
  ctx.playSound('fx_enemy_fire', transform.x);
};

export const LeechLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const target = entity.getComponent<TargetData>(ComponentType.Target);
    if (!transform || !motion || !state) return;

    const params = ctx.config.enemies[EnemyTypes.LEECH]?.params || {};
    const moveSpeed = params.moveSpeed ?? 14.0;
    const drainPerSec = params.drainPerSec ?? 2.5;
    const pulseInterval = params.pulseInterval ?? 2.4;
    const pulseSpeed = params.pulseSpeed ?? 9.5;
    const spinSpeed = params.spinSpeed ?? 4.5;

    const panels = ctx.getAllPanelRects();

    // --- STATE: HIJACKING (Latched onto panel) ---
    if (state.current === AI_STATE.HIJACKING && state.data.hijackedPanelId) {
      const panelId = state.data.hijackedPanelId as PanelId;
      const panel = panels.find((p) => p.id === panelId);

      if (!panel || panel.isDestroyed) {
        GameStream.set(hijackKey(panelId), 0);
        state.data.hijackedPanelId = undefined;
        state.current = AI_STATE.ACTIVE;
        if (target) {
          target.locked = false;
          target.id = null;
        }
        return;
      }

      if (visual) visual.rotation += spinSpeed * 1.9 * ctx.delta;

      // Ensure hijacked stream stays asserted while latched
      GameStream.set(hijackKey(panelId), 1);

      // Hover a fixed standoff off an exposed edge of the panel (outward normal)
      const hover = pickHoverPoint(transform.x, transform.y, panel, panels);
      motion.vx = (hover.x - transform.x) * 6.0;
      motion.vy = (hover.y - transform.y) * 6.0;
      const anchor = getNearestPointOnRect(transform.x, transform.y, panel);
      transform.rotation = Math.atan2(anchor.y - transform.y, anchor.x - transform.x);

      // Drain 2.5 HP/s
      ctx.damagePanel(panelId, drainPerSec * ctx.delta, {
        silent: true,
        source: { x: transform.x, y: transform.y },
      });

      // Pulsing amber siphon link (non-lethal drain) ending exactly on the panel's border
      const pulse = 0.5 + 0.5 * Math.sin(ctx.time * 12.0);
      pushDrainLink(ctx, transform.x, transform.y, panel, 0.78 + pulse * 0.2, true);

      // Fire 4-way LEECH_PULSE
      if (state.timers[AITimerID.PULSE] === undefined) {
        state.timers[AITimerID.PULSE] = pulseInterval * 0.5;
      }
      state.timers[AITimerID.PULSE]! -= ctx.delta;
      if (state.timers[AITimerID.PULSE]! <= 0) {
        state.timers[AITimerID.PULSE] = pulseInterval;
        fireFourWayPulse(entity, transform, state, ctx, pulseSpeed);
      }
      return;
    }

    // --- STATE: ACTIVE (Seek highest-HP non-hijacked panel) ---
    state.current = AI_STATE.ACTIVE;
    if (visual) visual.rotation += spinSpeed * ctx.delta;

    let chosenPanel: PanelRectInfo | null = null;
    if (target?.id && target.id !== 'PLAYER') {
      const existing = panels.find((p) => p.id === target.id && !p.isDestroyed);
      if (existing && GameStream.get(hijackKey(existing.id)) === 0) {
        chosenPanel = existing;
      }
    }
    if (!chosenPanel) {
      chosenPanel = pickLeechPanel(panels, transform.x, transform.y);
    }

    if (!chosenPanel) {
      // Fallback if all panels destroyed (e.g., Zen mode): pursue player & fire pulses
      const player = ctx.getPlayerPos();
      const px = player ? player.x : 0;
      const py = player ? player.y : 0;
      const dx = px - transform.x;
      const dy = py - transform.y;
      const dist = Math.hypot(dx, dy) || 1;
      motion.vx = (dx / dist) * moveSpeed * 0.75;
      motion.vy = (dy / dist) * moveSpeed * 0.75;
      transform.rotation = Math.atan2(dy, dx);

      state.timers[AITimerID.PULSE] = (state.timers[AITimerID.PULSE] ?? pulseInterval) - ctx.delta;
      if (state.timers[AITimerID.PULSE]! <= 0) {
        state.timers[AITimerID.PULSE] = pulseInterval;
        fireFourWayPulse(entity, transform, state, ctx, pulseSpeed);
      }
      return;
    }

    if (target) {
      target.id = chosenPanel.id;
      target.x = chosenPanel.x;
      target.y = chosenPanel.y;
      target.locked = true;
    }

    const edge = getNearestPointOnRect(transform.x, transform.y, chosenPanel);
    const dx = edge.x - transform.x;
    const dy = edge.y - transform.y;
    const distToEdge = Math.hypot(dx, dy);

    if (distToEdge <= LATCH_RANGE) {
      // Latch onto panel
      motion.vx = 0;
      motion.vy = 0;
      state.current = AI_STATE.HIJACKING;
      state.data.hijackedPanelId = chosenPanel.id;
      state.timers[AITimerID.PULSE] = pulseInterval * 0.45;
      GameStream.set(hijackKey(chosenPanel.id), 1);
      pushDrainLink(ctx, transform.x, transform.y, chosenPanel, 0.96, false);
      ctx.emitEvent(GameEvents.PANEL_HIJACKED, {
        id: chosenPanel.id as PanelId,
        leechId: entity.id as number,
      });
      return;
    }

    const nx = dx / distToEdge;
    const ny = dy / distToEdge;
    const blend = Math.min(1, ctx.delta * 6.0);
    motion.vx += (nx * moveSpeed - motion.vx) * blend;
    motion.vy += (ny * moveSpeed - motion.vy) * blend;
    transform.rotation = Math.atan2(ny, nx);
  },
};
