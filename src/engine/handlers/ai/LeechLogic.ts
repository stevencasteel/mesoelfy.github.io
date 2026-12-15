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
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { getNearestPointOnRect } from '@/engine/math/GeometryUtils';

const spawnPhase = new SpawnPhase();

/** Contract: hijack-drain tethers are NON-lethal data links, always amber. */
export const HIJACK_AMBER = '#FFB000';

const hijackKey = (id: string): StreamKey =>
  `PANEL_HIJACKED_${id.toUpperCase()}` as StreamKey;

const pickBestPanel = (panels: PanelRectInfo[]): PanelRectInfo | null => {
  let bestUnhijacked: PanelRectInfo | null = null;
  let bestUnhijackedHp = -1;
  let bestFallback: PanelRectInfo | null = null;
  let bestFallbackHp = -1;

  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    if (p.isDestroyed) continue;
    const hp = p.health ?? 0;
    const isHijacked = GameStream.get(hijackKey(p.id)) > 0;
    if (!isHijacked && hp > bestUnhijackedHp) {
      bestUnhijackedHp = hp;
      bestUnhijacked = p;
    }
    if (hp > bestFallbackHp) {
      bestFallbackHp = hp;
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

      // Anchor smoothly to the panel perimeter edge
      const anchor = getNearestPointOnRect(transform.x, transform.y, panel);
      const adx = anchor.x - transform.x;
      const ady = anchor.y - transform.y;
      motion.vx = adx * 8.0;
      motion.vy = ady * 8.0;
      transform.rotation = Math.atan2(panel.y - transform.y, panel.x - transform.x);

      // Drain 2.5 HP/s
      ctx.damagePanel(panelId, drainPerSec * ctx.delta, {
        silent: true,
        source: { x: transform.x, y: transform.y },
      });

      // Pulsing amber siphon tether (non-lethal drain link) to the hijacked panel center
      const pulse = 0.5 + 0.5 * Math.sin(ctx.time * 12.0);
      TelegraphBuffer.pushTether({
        x1: transform.x,
        y1: transform.y,
        x2: panel.x,
        y2: panel.y,
        color: HIJACK_AMBER,
        opacity: 0.78 + pulse * 0.2,
      });
      TelegraphBuffer.pushRing({
        x: transform.x,
        y: transform.y,
        radius: 1.05,
        progress: (ctx.time * 1.4) % 1,
        color: HIJACK_AMBER,
        opacity: 0.78,
      });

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
      chosenPanel = pickBestPanel(panels);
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

    if (distToEdge <= 1.3) {
      // Latch onto panel
      motion.vx = 0;
      motion.vy = 0;
      state.current = AI_STATE.HIJACKING;
      state.data.hijackedPanelId = chosenPanel.id;
      state.timers[AITimerID.PULSE] = pulseInterval * 0.45;
      GameStream.set(hijackKey(chosenPanel.id), 1);
      TelegraphBuffer.pushTether({
        x1: transform.x,
        y1: transform.y,
        x2: chosenPanel.x,
        y2: chosenPanel.y,
        color: HIJACK_AMBER,
        opacity: 0.96,
      });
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
