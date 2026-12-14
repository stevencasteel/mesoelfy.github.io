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
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { pointToSegmentDist, segmentIntersectsRect } from './SplicerLogic';

const spawnPhase = new SpawnPhase();

const BOSS_PHASE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'PHASE I // KERNEL_AWAKENING',
  2: 'PHASE II // OVERLOAD_PROTOCOL',
  3: 'PHASE III // SYSTEM_MELTDOWN',
};

const TWO_PI = Math.PI * 2;

const applyBeamDamage = (
  x1: number,
  y1: number,
  angle: number,
  beamLength: number,
  playerDmg: number,
  panelDmg: number,
  ctx: AIContext
) => {
  const x2 = x1 + Math.cos(angle) * beamLength;
  const y2 = y1 + Math.sin(angle) * beamLength;

  const player = ctx.getPlayerPos();
  if (player) {
    const pDist = pointToSegmentDist(player.x, player.y, x1, y1, x2, y2);
    if (pDist <= 0.95) {
      ctx.damagePlayer(playerDmg);
    }
  }

  const panels = ctx.getAllPanelRects();
  for (let i = 0; i < panels.length; i++) {
    const panel = panels[i];
    if (panel.isDestroyed) continue;
    if (segmentIntersectsRect(x1, y1, x2, y2, panel)) {
      ctx.damagePanel(panel.id as PanelId, panelDmg, { source: { x: x1, y: y1 } });
    }
  }
};

const fireRadialVolley = (
  entity: Entity,
  transform: TransformData,
  ctx: AIContext,
  count: number,
  baseAngle: number,
  weaponId: string,
  speed: number,
  damage: number
) => {
  for (let i = 0; i < count; i++) {
    const angle = baseAngle + (i / count) * TWO_PI;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    ctx.spawnProjectile(
      transform.x + dx * 1.45,
      transform.y + dy * 1.45,
      dx * speed,
      dy * speed,
      damage,
      weaponId,
      entity.id as number
    );
  }
  ctx.playSound('fx_enemy_fire', transform.x);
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

    // 1. Sync Boss HUD stream values
    const maxHp = Math.max(1, health.max);
    const curHp = Math.max(0, health.current);
    GameStream.set('BOSS_MAX_HP', maxHp);
    GameStream.set('BOSS_HP', curHp);

    // 2. Phase transitions (>66% P1, 33-66% P2, <33% P3)
    const hpRatio = curHp / maxHp;
    const hpPhase: 1 | 2 | 3 = hpRatio > 0.66 ? 1 : hpRatio > 0.33 ? 2 : 3;
    const prevPhase = (state.data.bossPhase ?? 1) as 1 | 2 | 3;
    const phase: 1 | 2 | 3 = hpPhase > prevPhase ? hpPhase : prevPhase;

    if (state.data.bossPhase !== phase) {
      state.data.bossPhase = phase;
      state.current = AI_STATE.ACTIVE;
      state.timers[AITimerID.BOSS_ATTACK] = 0.8;
      state.timers[AITimerID.LOCK] = undefined;
      state.timers[AITimerID.BEAM] = undefined;
      state.data.beamHitDone = false;

      GameStream.set('BOSS_PHASE', phase);
      ctx.emitEvent(GameEvents.BOSS_PHASE_CHANGED, {
        phase,
        label: BOSS_PHASE_LABELS[phase],
        x: transform.x,
        y: transform.y,
      });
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
    } else {
      GameStream.set('BOSS_PHASE', phase);
    }

    // Spawn 2 Aegis escorts once upon entering Phase 2+
    if (phase >= 2 && !state.data.bossPhase2EscortsSpawned) {
      state.data.bossPhase2EscortsSpawned = true;
      ctx.spawnEnemy(EnemyTypes.AEGIS, transform.x - 3.6, transform.y - 0.6);
      ctx.spawnEnemy(EnemyTypes.AEGIS, transform.x + 3.6, transform.y - 0.6);
    }

    // Gate on spawn materialization
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const params = ctx.config.enemies[EnemyTypes.BOSS_OVERLORD]?.params || {};
    const anchorY = params.anchorY ?? 3.5;
    const fig8AmpX = params.fig8AmpX ?? 6.5;
    const fig8AmpY = params.fig8AmpY ?? 1.6;
    const spiralInterval = params.spiralInterval ?? 1.8;
    const addInterval = params.addInterval ?? 8.0;
    const dashTelegraph = params.dashTelegraph ?? 0.85;
    const dashSpeed = params.dashSpeed ?? 24.0;
    const spinSpeed = params.spinSpeed ?? 1.8;

    const tempo = phase === 3 ? 1.35 : 1.0;
    const player = ctx.getPlayerPos();
    const px = player ? player.x : 0;
    const py = player ? player.y : 0;

    if (visual) {
      visual.rotation += spinSpeed * tempo * ctx.delta;
    }

    // Helper for smooth figure-8 flight
    const steerFigure8 = (speedMult: number) => {
      state.data.weavePhase = (state.data.weavePhase ?? 0) + ctx.delta * 0.72 * speedMult;
      const w = state.data.weavePhase;
      const targetX = Math.sin(w) * fig8AmpX;
      const targetY = anchorY + Math.sin(w * 2.0) * fig8AmpY;
      motion.vx += ((targetX - transform.x) * 2.6 - motion.vx) * Math.min(1, ctx.delta * 5.0);
      motion.vy += ((targetY - transform.y) * 2.6 - motion.vy) * Math.min(1, ctx.delta * 5.0);
      transform.rotation = Math.atan2(py - transform.y, px - transform.x);
    };

    // =========================================================================
    // PHASE 1 (>66% HP): Figure-8 + 6-way BOSS_ORB spiral + 2 drillers / 8s
    // =========================================================================
    if (phase === 1) {
      steerFigure8(1.0);

      // 6-way BOSS_ORB spiral
      state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? spiralInterval) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
        state.timers[AITimerID.BOSS_ATTACK] = spiralInterval;
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;
        fireRadialVolley(entity, transform, ctx, 6, idx * 0.36, WeaponIDs.BOSS_ORB, 11.0, 3);
      }

      // 2 drillers every 8s
      state.timers[AITimerID.BOSS_ADD] = (state.timers[AITimerID.BOSS_ADD] ?? addInterval) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ADD]! <= 0) {
        state.timers[AITimerID.BOSS_ADD] = addInterval;
        if (ctx.getAllEnemies().length < 22) {
          ctx.spawnEnemy(EnemyTypes.DRILLER, transform.x - 2.6, transform.y - 1.4);
          ctx.spawnEnemy(EnemyTypes.DRILLER, transform.x + 2.6, transform.y - 1.4);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE 2 (33-66% HP): Twin Cross-Arena Splicer Sweeps + Telegraphed Dash Slam
    // =========================================================================
    if (phase === 2) {
      const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 - 2.4 : 13.5;
      const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 - 2.0 : 7.0;

      // Active Dash Slam state
      if (state.current === AI_STATE.DASH_SLAM) {
        const tx = state.data.bossDashTargetX ?? 0;
        const ty = state.data.bossDashTargetY ?? 0;
        const lockTimer = state.timers[AITimerID.LOCK] ?? 0;

        if (lockTimer > 0) {
          // Telegraph dash lane
          motion.vx *= Math.max(0, 1 - ctx.delta * 10);
          motion.vy *= Math.max(0, 1 - ctx.delta * 10);
          const nextLock = lockTimer - ctx.delta;
          state.timers[AITimerID.LOCK] = nextLock;
          const progress = Math.max(0, Math.min(1, 1 - nextLock / dashTelegraph));

          TelegraphBuffer.pushLane({
            x1: transform.x,
            y1: transform.y,
            x2: tx,
            y2: ty,
            width: 2.8,
            color: PALETTE.EMBER.PRIMARY,
            opacity: 0.42 + progress * 0.5,
          });
          transform.rotation = Math.atan2(ty - transform.y, tx - transform.x);
          return;
        }

        // Execute high-speed dash slam along lane
        const dx = tx - transform.x;
        const dy = ty - transform.y;
        const dist = Math.hypot(dx, dy);
        const slamTime = (state.timers[AITimerID.BEAM] ?? 0.85) - ctx.delta;
        state.timers[AITimerID.BEAM] = slamTime;

        TelegraphBuffer.pushLane({
          x1: transform.x,
          y1: transform.y,
          x2: tx,
          y2: ty,
          width: 2.6,
          color: PALETTE.EMBER.CORE,
          opacity: 0.85,
        });

        if (dist <= 1.2 || slamTime <= 0) {
          motion.vx = 0;
          motion.vy = 0;
          ctx.emitEvent(GameEvents.SHOCKWAVE, {
            x: transform.x,
            y: transform.y,
            radius: 12,
            color: PALETTE.EMBER.PRIMARY,
            intensity: 0.9,
          });
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.55 });
          ctx.playSound('fx_impact_heavy', transform.x);
          fireRadialVolley(entity, transform, ctx, 8, Math.PI / 8, WeaponIDs.BOSS_ORB, 10.5, 3);

          if (player && Math.hypot(px - transform.x, py - transform.y) <= 2.9) {
            ctx.damagePlayer(6);
          }

          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.65;
          return;
        }

        motion.vx = (dx / dist) * dashSpeed;
        motion.vy = (dy / dist) * dashSpeed;
        transform.rotation = Math.atan2(dy, dx);
        return;
      }

      // Active Twin Cross-Arena Splicer Sweep states
      if (state.current === AI_STATE.LOCKING || state.current === AI_STATE.LOCKED || state.current === AI_STATE.FIRE_BEAM) {
        motion.vx *= Math.max(0, 1 - ctx.delta * 8);
        motion.vy *= Math.max(0, 1 - ctx.delta * 8);

        const baseAngle = state.data.lockedAngle ?? Math.atan2(py - transform.y, px - transform.x);
        const spread = 0.38;
        const aLeft = baseAngle - spread;
        const aRight = baseAngle + spread;
        const beamLen = 44.0;

        if (state.current === AI_STATE.LOCKING) {
          // Track player gently during lock phase
          const desired = Math.atan2(py - transform.y, px - transform.x);
          let diff = desired - baseAngle;
          while (diff > Math.PI) diff -= TWO_PI;
          while (diff < -Math.PI) diff += TWO_PI;
          state.data.lockedAngle = baseAngle + diff * Math.min(1, ctx.delta * 2.4);

          const timer = (state.timers[AITimerID.LOCK] ?? 0.85) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          const curA = state.data.lockedAngle;

          for (const ang of [curA - spread, curA + spread]) {
            TelegraphBuffer.pushBeam({
              x1: transform.x,
              y1: transform.y,
              x2: transform.x + Math.cos(ang) * beamLen,
              y2: transform.y + Math.sin(ang) * beamLen,
              width: 0.2,
              color: PALETTE.MAGENTA.PRIMARY,
              opacity: 0.65,
              phase: 'locking',
            });
          }

          if (timer <= 0) {
            state.current = AI_STATE.LOCKED;
            state.timers[AITimerID.LOCK] = 0.42;
            if (effect) effect.flash = 0.6;
          }
          return;
        }

        if (state.current === AI_STATE.LOCKED) {
          const timer = (state.timers[AITimerID.LOCK] ?? 0.42) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          for (const ang of [aLeft, aRight]) {
            TelegraphBuffer.pushBeam({
              x1: transform.x,
              y1: transform.y,
              x2: transform.x + Math.cos(ang) * beamLen,
              y2: transform.y + Math.sin(ang) * beamLen,
              width: 0.42,
              color: PALETTE.MAGENTA.LIGHT,
              opacity: 0.9,
              phase: 'locked',
            });
          }
          if (timer <= 0) {
            state.current = AI_STATE.FIRE_BEAM;
            state.timers[AITimerID.BEAM] = 0.28;
            state.data.beamHitDone = false;
          }
          return;
        }

        // FIRE_BEAM
        if (!state.data.beamHitDone) {
          state.data.beamHitDone = true;
          ctx.playSound('fx_railgun_fire', transform.x);
          ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.48 });
          applyBeamDamage(transform.x, transform.y, aLeft, beamLen, 6, 10, ctx);
          applyBeamDamage(transform.x, transform.y, aRight, beamLen, 6, 10, ctx);
        }

        const timer = (state.timers[AITimerID.BEAM] ?? 0.28) - ctx.delta;
        state.timers[AITimerID.BEAM] = timer;
        for (const ang of [aLeft, aRight]) {
          TelegraphBuffer.pushBeam({
            x1: transform.x,
            y1: transform.y,
            x2: transform.x + Math.cos(ang) * beamLen,
            y2: transform.y + Math.sin(ang) * beamLen,
            width: 1.05 * Math.max(0.25, timer / 0.28),
            color: PALETTE.MAGENTA.PRIMARY,
            opacity: 1.0,
            phase: 'firing',
          });
        }
        if (timer <= 0) {
          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.5;
        }
        return;
      }

      // Cruise in figure-8 between Phase 2 patterns
      steerFigure8(1.1);
      state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? 1.5) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;

        if (idx % 2 === 1) {
          // Twin cross-arena Splicer sweeps
          state.current = AI_STATE.LOCKING;
          state.timers[AITimerID.LOCK] = 0.85;
          state.data.lockedAngle = Math.atan2(py - transform.y, px - transform.x);
          state.data.beamHitDone = false;
          ctx.playSound('fx_railgun_charge', transform.x);
        } else {
          // Telegraphed Dash Slam
          state.current = AI_STATE.DASH_SLAM;
          state.data.bossDashTargetX = Math.max(-halfW, Math.min(halfW, px));
          state.data.bossDashTargetY = Math.max(-halfH, Math.min(halfH, py));
          state.timers[AITimerID.LOCK] = dashTelegraph;
          state.timers[AITimerID.BEAM] = 0.85;
          ctx.playSound('fx_railgun_charge', transform.x);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE 3 (<33% HP): 1.35x tempo, alternating BOSS_ORB & BOSS_ORB_SOLID rings + Splicer snipe
    // =========================================================================
    steerFigure8(tempo);

    // Alternating radial rings at 1.35x tempo
    const ringInterval = spiralInterval / tempo;
    state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? ringInterval) - ctx.delta;
    if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
      state.timers[AITimerID.BOSS_ATTACK] = ringInterval;
      const idx = (state.data.bossPatternIndex ?? 0) + 1;
      state.data.bossPatternIndex = idx;

      if (idx % 2 === 0) {
        // Indestructible solid crimson ring (8 orbs with clean dodge gaps)
        fireRadialVolley(entity, transform, ctx, 8, idx * 0.25, WeaponIDs.BOSS_ORB_SOLID, 10.5 * 1.1, 4);
      } else {
        // Shootable magenta ring (10 orbs)
        fireRadialVolley(entity, transform, ctx, 10, idx * 0.25, WeaponIDs.BOSS_ORB, 11.5 * 1.1, 3);
      }
    }

    // Concurrent Splicer snipe cycle (accelerated 1.35x)
    const beamLen = 44.0;
    if (state.current === AI_STATE.LOCKING) {
      const desired = Math.atan2(py - transform.y, px - transform.x);
      const curA = state.data.lockedAngle ?? desired;
      let diff = desired - curA;
      while (diff > Math.PI) diff -= TWO_PI;
      while (diff < -Math.PI) diff += TWO_PI;
      const nextA = curA + diff * Math.min(1, ctx.delta * 3.8);
      state.data.lockedAngle = nextA;

      const timer = (state.timers[AITimerID.LOCK] ?? 0.7) - ctx.delta;
      state.timers[AITimerID.LOCK] = timer;

      TelegraphBuffer.pushBeam({
        x1: transform.x,
        y1: transform.y,
        x2: transform.x + Math.cos(nextA) * beamLen,
        y2: transform.y + Math.sin(nextA) * beamLen,
        width: 0.2,
        color: PALETTE.MAGENTA.PRIMARY,
        opacity: 0.72,
        phase: 'locking',
      });

      if (timer <= 0) {
        state.current = AI_STATE.LOCKED;
        state.timers[AITimerID.LOCK] = 0.36;
        if (effect) effect.flash = 0.7;
      }
    } else if (state.current === AI_STATE.LOCKED) {
      const ang = state.data.lockedAngle ?? transform.rotation;
      const timer = (state.timers[AITimerID.LOCK] ?? 0.36) - ctx.delta;
      state.timers[AITimerID.LOCK] = timer;

      TelegraphBuffer.pushBeam({
        x1: transform.x,
        y1: transform.y,
        x2: transform.x + Math.cos(ang) * beamLen,
        y2: transform.y + Math.sin(ang) * beamLen,
        width: 0.4,
        color: PALETTE.MAGENTA.LIGHT,
        opacity: 0.92,
        phase: 'locked',
      });

      if (timer <= 0) {
        state.current = AI_STATE.FIRE_BEAM;
        state.timers[AITimerID.BEAM] = 0.24;
        state.data.beamHitDone = false;
      }
    } else if (state.current === AI_STATE.FIRE_BEAM) {
      const ang = state.data.lockedAngle ?? transform.rotation;
      if (!state.data.beamHitDone) {
        state.data.beamHitDone = true;
        ctx.playSound('fx_railgun_fire', transform.x);
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.45 });
        applyBeamDamage(transform.x, transform.y, ang, beamLen, 6, 12, ctx);
      }

      const timer = (state.timers[AITimerID.BEAM] ?? 0.24) - ctx.delta;
      state.timers[AITimerID.BEAM] = timer;
      TelegraphBuffer.pushBeam({
        x1: transform.x,
        y1: transform.y,
        x2: transform.x + Math.cos(ang) * beamLen,
        y2: transform.y + Math.sin(ang) * beamLen,
        width: 1.0 * Math.max(0.25, timer / 0.24),
        color: PALETTE.MAGENTA.PRIMARY,
        opacity: 1.0,
        phase: 'firing',
      });

      if (timer <= 0) {
        state.current = AI_STATE.ACTIVE;
        state.timers[AITimerID.COOLDOWN] = 2.1 / tempo;
      }
    } else {
      state.timers[AITimerID.COOLDOWN] = (state.timers[AITimerID.COOLDOWN] ?? 1.8) - ctx.delta;
      if (state.timers[AITimerID.COOLDOWN]! <= 0) {
        state.current = AI_STATE.LOCKING;
        state.timers[AITimerID.LOCK] = 0.7 / tempo;
        state.data.lockedAngle = Math.atan2(py - transform.y, px - transform.x);
        state.data.beamHitDone = false;
        ctx.playSound('fx_railgun_charge', transform.x);
      }
    }
  },
};
