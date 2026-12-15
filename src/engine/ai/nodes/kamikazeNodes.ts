import { BTNode, NodeState } from '@/engine/ai/behavior/types';
import { Entity } from '@/engine/ecs/Entity';
import { AIContext, THREAT_STANDOFF_RADIUS } from '@/engine/handlers/ai/types';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { TargetData } from '@/engine/ecs/components/TargetData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { EnemyType } from '@/engine/config/Identifiers';

const TWO_PI = Math.PI * 2;
/** Banking boost while peeling off during the post-hit mercy window. */
const PEEL_OFF_TURN_MULT = 2.6;

/**
 * Kamikaze pursuit with a capped turn rate: the drone always flies forward along its heading and
 * can only bank toward the target at `turnRate` rad/s. A ship that sidesteps late makes it
 * overshoot and swing round in a wide loop instead of being tracked perfectly. Knockback
 * (stunTimer) suspends steering so the impulse is allowed to play out.
 */
export class BankingCharge extends BTNode {
  constructor(private speedKey: string = 'moveSpeed', private turnKey: string = 'turnRate') {
    super();
  }

  tick(entity: Entity, context: AIContext): NodeState {
    const transform = entity.getComponent<TransformData>(ComponentType.Transform);
    const motion = entity.getComponent<MotionData>(ComponentType.Motion);
    const target = entity.getComponent<TargetData>(ComponentType.Target);
    const state = entity.getComponent<AIStateData>(ComponentType.State);
    const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
    if (!transform || !motion || !target || !identity || !state) return NodeState.FAILURE;

    if (state.stunTimer > 0) {
      state.stunTimer -= context.delta;
      return NodeState.RUNNING;
    }

    const params = context.config.enemies[identity.variant as EnemyType]?.params || {};
    const speed = params[this.speedKey] ?? 9.6;
    const turnRate = params[this.turnKey] ?? 2.6;

    const dx = target.x - transform.x;
    const dy = target.y - transform.y;
    let desired = Math.atan2(dy, dx);
    let bank = turnRate;

    // Mercy window: don't dive the ship that was just hit - bank onto a tangent and circle it
    if (context.mercy > 0 && target.type === 'PLAYER') {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < THREAT_STANDOFF_RADIUS + 1.5) {
        const orbitDir = ((entity.id as number) & 1) === 0 ? 1 : -1;
        const outward = Math.atan2(-dy, -dx);
        desired = outward + orbitDir * (dist < THREAT_STANDOFF_RADIUS ? 1.1 : Math.PI * 0.5);
        bank = turnRate * PEEL_OFF_TURN_MULT;
      }
    }

    let heading = state.data.heading;
    if (heading === undefined) heading = desired;

    let diff = desired - heading;
    while (diff > Math.PI) diff -= TWO_PI;
    while (diff < -Math.PI) diff += TWO_PI;
    const maxStep = bank * context.delta;
    heading += diff > maxStep ? maxStep : diff < -maxStep ? -maxStep : diff;
    state.data.heading = heading;

    motion.vx = Math.cos(heading) * speed;
    motion.vy = Math.sin(heading) * speed;
    transform.rotation = heading;
    return NodeState.RUNNING;
  }
}
