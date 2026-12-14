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

const fireAlternatingRadialVolley = (
  entity: Entity,
  transform: TransformData,
  ctx: AIContext,
  count: number,
  baseAngle: number,
  speed: number,
  damage: number
) => {
  for (let i = 0; i < count; i++) {
    const angle = baseAngle + (i / count) * TWO_PI;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const isSolid = i % 2 === 1;
    const weaponId = isSolid ? WeaponIDs.BOSS_ORB_SOLID : WeaponIDs.BOSS_ORB;
    const orbDamage = isSolid ? damage + 1 : damage;
    ctx.spawnProjectile(
      transform.x + dx * 1.65,
      transform.y + dy * 1.65,
      dx * speed,
      dy * speed,
      orbDamage,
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

    // 2. Phase transitions (>66% P1, 33-66% P2, <33% P3) + clean first-tick handling for forced phase jumps
    const hpRatio = curHp / maxHp;
    const hpPhase: 1 | 2 | 3 = hpRatio > 0.66 ? 1 : hpRatio > 0.33 ? 2 : 3;
    const requestedPhase = (state.data.bossPhase ?? 1) as 1 | 2 | 3;
    const phase: 1 | 2 | 3 = hpPhase > requestedPhase ? hpPhase : requestedPhase;
    const prevApplied = state.treeState.appliedBossPhase;

    if (prevApplied !== phase) {
      state.treeState.appliedBossPhase = phase;
      state.data.bossPhase = phase;
      if (state.current !== AI_STATE.SPAWN) {
        state.current = AI_STATE.ACTIVE;
      }
      state.timers[AITimerID.LOCK] = undefined;
      state.timers[AITimerID.BEAM] = undefined;
      state.data.beamHitDone = false;

      if (phase === 1) {
        state.timers[AITimerID.BOSS_ATTACK] = 0.25;
        state.timers[AITimerID.BOSS_ADD] = 4.5;
      } else if (phase === 2) {
        state.timers[AITimerID.BOSS_ATTACK] = 0.25;
      } else {
        state.timers[AITimerID.BOSS_ATTACK] = 0.15;
        state.timers[AITimerID.COOLDOWN] = 0.05;
        state.timers[AITimerID.PULSE] = 0.45;
        state.data.lockedAngle = state.data.lockedAngle ?? 0;
      }

      GameStream.set('BOSS_PHASE', phase);
      if (prevApplied !== undefined || phase > 1) {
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
    const anchorY = params.anchorY ?? 2.8;
    const fig8AmpX = params.fig8AmpX ?? 6.5;
    const fig8AmpY = params.fig8AmpY ?? 1.4;
    const spiralInterval = params.spiralInterval ?? 1.1;
    const addInterval = params.addInterval ?? 6.0;
    const dashTelegraph = params.dashTelegraph ?? 0.75;
    const dashSpeed = params.dashSpeed ?? 25.0;
    const spinSpeed = params.spinSpeed ?? 1.8;

    const tempo = phase === 3 ? 1.4 : 1.0;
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
    // PHASE 1 (>66% HP): Figure-8 + 10-way alternating NieR curtain / 1.1s + 2 drillers / 6s
    // =========================================================================
    if (phase === 1) {
      steerFigure8(1.0);

      state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? 0.25) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
        state.timers[AITimerID.BOSS_ATTACK] = spiralInterval;
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;
        fireAlternatingRadialVolley(entity, transform, ctx, 10, idx * 0.32, 11.2, 3);
      }

      // 2 drillers every 6s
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
    // PHASE 2 (33-66% HP): Twin Cross-Arena Splicer Sweeps + Telegraphed Dash Slam + 12-way Burst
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
          // Telegraph amber dash lane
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
            width: 3.1,
            color: PALETTE.EMBER.CORE,
            opacity: 0.55 + progress * 0.45,
          });
          transform.rotation = Math.atan2(ty - transform.y, tx - transform.x);
          return;
        }

        // Execute high-speed dash slam along lane
        const dx = tx - transform.x;
        const dy = ty - transform.y;
        const dist = Math.hypot(dx, dy);
        const slamTime = (state.timers[AITimerID.BEAM] ?? 0.8) - ctx.delta;
        state.timers[AITimerID.BEAM] = slamTime;

        TelegraphBuffer.pushLane({
          x1: transform.x,
          y1: transform.y,
          x2: tx,
          y2: ty,
          width: 2.9,
          color: PALETTE.EMBER.PRIMARY,
          opacity: 0.92,
        });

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
          fireAlternatingRadialVolley(entity, transform, ctx, 12, Math.PI / 12, 11.0, 3);

          if (player && Math.hypot(px - transform.x, py - transform.y) <= 2.9) {
            ctx.damagePlayer(6);
          }

          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.2;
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
        const spread = 0.36;
        const aLeft = baseAngle - spread;
        const aRight = baseAngle + spread;
        const beamLen = 46.0;

        if (state.current === AI_STATE.LOCKING) {
          const desired = Math.atan2(py - transform.y, px - transform.x);
          let diff = desired - baseAngle;
          while (diff > Math.PI) diff -= TWO_PI;
          while (diff < -Math.PI) diff += TWO_PI;
          state.data.lockedAngle = baseAngle + diff * Math.min(1, ctx.delta * 2.6);

          const timer = (state.timers[AITimerID.LOCK] ?? 0.65) - ctx.delta;
          state.timers[AITimerID.LOCK] = timer;
          const curA = state.data.lockedAngle;

          for (const ang of [curA - spread, curA + spread]) {
            TelegraphBuffer.pushBeam({
              x1: transform.x,
              y1: transform.y,
              x2: transform.x + Math.cos(ang) * beamLen,
              y2: transform.y + Math.sin(ang) * beamLen,
              width: 0.35,
              color: PALETTE.MAGENTA.PRIMARY,
              opacity: 0.8,
              phase: 'locking',
            });
          }

          if (timer <= 0) {
            state.current = AI_STATE.LOCKED;
            state.timers[AITimerID.LOCK] = 0.42;
            if (effect) effect.flash = 0.65;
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
              width: 0.6,
              color: PALETTE.MAGENTA.LIGHT,
              opacity: 0.95,
              phase: 'locked',
            });
          }
          if (timer <= 0) {
            state.current = AI_STATE.FIRE_BEAM;
            state.timers[AITimerID.BEAM] = 0.32;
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
          fireAlternatingRadialVolley(entity, transform, ctx, 12, baseAngle, 11.2, 3);
        }

        const timer = (state.timers[AITimerID.BEAM] ?? 0.32) - ctx.delta;
        state.timers[AITimerID.BEAM] = timer;
        for (const ang of [aLeft, aRight]) {
          TelegraphBuffer.pushBeam({
            x1: transform.x,
            y1: transform.y,
            x2: transform.x + Math.cos(ang) * beamLen,
            y2: transform.y + Math.sin(ang) * beamLen,
            width: 1.25 * Math.max(0.35, timer / 0.32),
            color: PALETTE.MAGENTA.PRIMARY,
            opacity: 1.0,
            phase: 'firing',
          });
        }
        if (timer <= 0) {
          state.current = AI_STATE.ACTIVE;
          state.timers[AITimerID.BOSS_ATTACK] = 1.15;
        }
        return;
      }

      // Cruise in figure-8 between Phase 2 patterns
      steerFigure8(1.1);
      state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? 0.25) - ctx.delta;
      if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
        const idx = (state.data.bossPatternIndex ?? 0) + 1;
        state.data.bossPatternIndex = idx;

        if (idx % 2 === 1) {
          // Twin cross-arena Splicer sweeps
          state.current = AI_STATE.LOCKING;
          state.timers[AITimerID.LOCK] = 0.65;
          state.data.lockedAngle = Math.atan2(py - transform.y, px - transform.x);
          state.data.beamHitDone = false;
          ctx.playSound('fx_railgun_charge', transform.x);
        } else {
          // Telegraphed amber Dash Slam
          state.current = AI_STATE.DASH_SLAM;
          state.data.bossDashTargetX = Math.max(-halfW, Math.min(halfW, px));
          state.data.bossDashTargetY = Math.max(-halfH, Math.min(halfH, py));
          state.timers[AITimerID.LOCK] = dashTelegraph;
          state.timers[AITimerID.BEAM] = 0.8;
          ctx.playSound('fx_railgun_charge', transform.x);
        }
      }
      return;
    }

    // =========================================================================
    // PHASE 3 (SYSTEM_MELTDOWN, <33% HP):
    // 4 simultaneous rotating cross-arena meltdown beams + 16-way spiraling alternating curtains
    // every 0.85s + frequent SHOCKWAVE pulses
    // =========================================================================
    steerFigure8(tempo);

    // 16-way spiraling alternating BOSS_ORB / BOSS_ORB_SOLID curtain every 0.85s
    state.timers[AITimerID.BOSS_ATTACK] = (state.timers[AITimerID.BOSS_ATTACK] ?? 0.15) - ctx.delta;
    if (state.timers[AITimerID.BOSS_ATTACK]! <= 0) {
      state.timers[AITimerID.BOSS_ATTACK] = 0.85;
      const idx = (state.data.bossPatternIndex ?? 0) + 1;
      state.data.bossPatternIndex = idx;
      fireAlternatingRadialVolley(entity, transform, ctx, 16, idx * 0.24, 11.8, 3);
    }

    // Frequent SHOCKWAVE meltdown pulses
    state.timers[AITimerID.PULSE] = (state.timers[AITimerID.PULSE] ?? 0.45) - ctx.delta;
    if (state.timers[AITimerID.PULSE]! <= 0) {
      state.timers[AITimerID.PULSE] = 1.65;
      ctx.emitEvent(GameEvents.SHOCKWAVE, {
        x: transform.x,
        y: transform.y,
        radius: 15,
        color: PALETTE.RED.CRITICAL,
        intensity: 0.95,
      });
      ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.35 });
    }

    // 4 simultaneous rotating cross-arena meltdown beams (alternating locked -> firing)
    const beamLen = 46.0;
    const beamAngle = (state.data.lockedAngle ?? 0) + ctx.delta * 0.45;
    state.data.lockedAngle = beamAngle;

    if (state.current === AI_STATE.LOCKED) {
      const timer = (state.timers[AITimerID.LOCK] ?? 0.5) - ctx.delta;
      state.timers[AITimerID.LOCK] = timer;

      for (let k = 0; k < 4; k++) {
        const ang = beamAngle + k * (Math.PI * 0.5);
        TelegraphBuffer.pushBeam({
          x1: transform.x,
          y1: transform.y,
          x2: transform.x + Math.cos(ang) * beamLen,
          y2: transform.y + Math.sin(ang) * beamLen,
          width: 0.58,
          color: k % 2 === 0 ? PALETTE.MAGENTA.LIGHT : PALETTE.RED.LIGHT,
          opacity: 0.94,
          phase: 'locked',
        });
      }

      if (timer <= 0) {
        state.current = AI_STATE.FIRE_BEAM;
        state.timers[AITimerID.BEAM] = 0.5;
        state.data.beamHitDone = false;
      }
    } else if (state.current === AI_STATE.FIRE_BEAM) {
      if (!state.data.beamHitDone) {
        state.data.beamHitDone = true;
        ctx.playSound('fx_railgun_fire', transform.x);
        ctx.emitEvent(GameEvents.TRAUMA_ADDED, { amount: 0.5 });
        for (let k = 0; k < 4; k++) {
          const ang = beamAngle + k * (Math.PI * 0.5);
          applyBeamDamage(transform.x, transform.y, ang, beamLen, 6, 10, ctx);
        }
      }

      const timer = (state.timers[AITimerID.BEAM] ?? 0.5) - ctx.delta;
      state.timers[AITimerID.BEAM] = timer;
      const w = 1.3 * Math.max(0.45, timer / 0.5);

      for (let k = 0; k < 4; k++) {
        const ang = beamAngle + k * (Math.PI * 0.5);
        TelegraphBuffer.pushBeam({
          x1: transform.x,
          y1: transform.y,
          x2: transform.x + Math.cos(ang) * beamLen,
          y2: transform.y + Math.sin(ang) * beamLen,
          width: w,
          color: k % 2 === 0 ? PALETTE.RED.CRITICAL : PALETTE.MAGENTA.PRIMARY,
          opacity: 1.0,
          phase: 'firing',
        });
      }

      if (timer <= 0) {
        state.current = AI_STATE.LOCKED;
        state.timers[AITimerID.LOCK] = 0.5;
        if (effect) effect.flash = 0.6;
      }
    } else {
      state.timers[AITimerID.COOLDOWN] = (state.timers[AITimerID.COOLDOWN] ?? 0.05) - ctx.delta;
      if (state.timers[AITimerID.COOLDOWN]! <= 0) {
        state.current = AI_STATE.LOCKED;
        state.timers[AITimerID.LOCK] = 0.45;
        state.data.beamHitDone = false;
        ctx.playSound('fx_railgun_charge', transform.x);
      }
    }
  },
};
