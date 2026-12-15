import { Entity } from '@/engine/ecs/Entity';
import { EnemyLogic, AIContext, THREAT_STANDOFF_RADIUS } from './types';
import { SpawnPhase } from '@/engine/ai/nodes/logic';
import { NodeState } from '@/engine/ai/behavior/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TargetData } from '@/engine/ecs/components/TargetData';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { EnemyType, EnemyTypes } from '@/engine/config/Identifiers';

const spawnPhase = new SpawnPhase();

export const MitosisLogic: EnemyLogic = {
  update: (entity: Entity, ctx: AIContext) => {
    if (spawnPhase.tick(entity, ctx) !== NodeState.SUCCESS) return;

    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
    const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
    const target = entity.getComponent<TargetData>(ComponentType.Target);
    if (!transform || !motion || !state || !identity) return;

    const variant = identity.variant as EnemyType;
    const isShard = variant === EnemyTypes.MITOSIS_SHARD;
    const params = ctx.config.enemies[variant]?.params || {};

    const moveSpeed = params.moveSpeed ?? (isShard ? 13.5 : 7.5);
    const waveAmp = params.waveAmp ?? (isShard ? 1.6 : 3.5);
    const waveFreq = params.waveFreq ?? (isShard ? 5.5 : 3.2);
    const spinSpeed = params.spinSpeed ?? (isShard ? 9.0 : 4.0);

    state.current = AI_STATE.ACTIVE;

    if (state.data.weavePhase === undefined) {
      state.data.weavePhase = ((entity.id as number) * 1.7) % (Math.PI * 2);
    }
    state.data.weavePhase += ctx.delta * waveFreq;

    const player = ctx.getPlayerPos();
    const tx = player ? player.x : (target?.x ?? 0);
    const ty = player ? player.y : (target?.y ?? 0);

    const dx = tx - transform.x;
    const dy = ty - transform.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 0.001) {
      let fx = dx / dist;
      let fy = dy / dist;
      const perpX = -fy;
      const perpY = fx;

      // Mercy window after a hit lands: circle the ship at stand-off range instead of ramming it
      if (ctx.mercy > 0 && player && dist < THREAT_STANDOFF_RADIUS + 1.0) {
        const dir = ((entity.id as number) & 1) === 0 ? 1 : -1;
        const out = dist < THREAT_STANDOFF_RADIUS ? 0.8 : 0.0;
        const ox = perpX * dir - fx * out;
        const oy = perpY * dir - fy * out;
        const len = Math.sqrt(ox * ox + oy * oy) || 1;
        fx = ox / len;
        fy = oy / len;
      }

      // Mitosis shards lunge aggressively straight at close range
      const weaveDamp = isShard && dist < 3.2 ? Math.max(0.15, dist / 3.2) : 1.0;
      const lateral = Math.sin(state.data.weavePhase) * waveAmp * weaveDamp;

      const rawVx = fx * moveSpeed + perpX * lateral;
      const rawVy = fy * moveSpeed + perpY * lateral;

      // Keep sprint magnitude faithful on shards while preserving sine-wave pursuit
      const blend = Math.min(1, ctx.delta * (isShard ? 9.0 : 5.5));
      motion.vx += (rawVx - motion.vx) * blend;
      motion.vy += (rawVy - motion.vy) * blend;
      transform.rotation = Math.atan2(motion.vy, motion.vx);
    }

    if (visual) {
      visual.rotation += spinSpeed * ctx.delta;
      const pulse = 1.0 + Math.sin(state.data.weavePhase * 1.5) * (isShard ? 0.08 : 0.12);
      visual.dynamicScaleX = pulse;
      visual.dynamicScaleY = 2.0 - pulse;
    }
  },
};
