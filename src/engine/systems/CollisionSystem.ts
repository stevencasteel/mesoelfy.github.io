import { IGameSystem, IPhysicsSystem, ICombatSystem, IEntityRegistry } from '@/engine/interfaces';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { ColliderData } from '@/engine/ecs/components/ColliderData';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';
import { Query } from '@/engine/ecs/Query';

export class CollisionSystem implements IGameSystem {
  private queryBuffer = new Int32Array(SYS_LIMITS.MAX_COLLISION_RESULTS);
  private handledPairs = new Set<number>(); 
  
  // CACHED QUERY
  private collisionQuery = new Query({ all: [ComponentType.Collider, ComponentType.Transform] });

  constructor(
    private physicsSystem: IPhysicsSystem,
    private combatSystem: ICombatSystem,
    private registry: IEntityRegistry
  ) {}

  update(_delta: number, _time: number): void {
    const spatial = this.physicsSystem.spatialGrid;
    const collidables = this.registry.query(this.collisionQuery);
    
    this.handledPairs.clear();

    for (const entity of collidables) {
        if (!entity.active) continue;
        const collider = entity.getComponent<ColliderData>(ComponentType.Collider);
        const transform = entity.getComponent<TransformData>(ComponentType.Transform);
        
        if (!collider || collider.mask === 0 || !transform) continue;

        const state = entity.getComponent<AIStateData>(ComponentType.State);
        if (state && state.current === 'SPAWN') continue;

        const queryRad = collider.shape === 'BOX' 
            ? Math.sqrt((collider.width/2)**2 + (collider.height/2)**2) + 1.0
            : collider.radius + 1.0;

        const count = spatial.query(transform.x, transform.y, queryRad, this.queryBuffer);

        for (let i = 0; i < count; i++) {
            const otherId = this.queryBuffer[i];
            if (otherId === entity.id) continue;

            const other = this.registry.getEntity(otherId);
            if (!other || !other.active) continue;

            const otherCollider = other.getComponent<ColliderData>(ComponentType.Collider);
            if (!otherCollider) continue;

            const aHitsB = (collider.mask & otherCollider.layer) !== 0;
            const bHitsA = (otherCollider.mask & collider.layer) !== 0;
            if (!aHitsB && !bHitsA) continue;

            // Most neighbours can't interact (bullets beside bullets), so dedupe only after the masks
            const idA = entity.id as number;
            const pairKey = (Math.min(idA, otherId) << 16) | Math.max(idA, otherId);
            if (this.handledPairs.has(pairKey)) continue;
            this.handledPairs.add(pairKey);

            const otherTransform = other.getComponent<TransformData>(ComponentType.Transform);
            if (!otherTransform) continue;

            if (this.checkCollision(transform, collider, otherTransform, otherCollider)) {
                this.combatSystem.resolveCollision(entity, other);
            }
        }
    }
  }

  private checkCollision(
      tA: TransformData, cA: ColliderData, 
      tB: TransformData, cB: ColliderData
  ): boolean {
      if (cA.shape === 'CIRCLE' && cB.shape === 'CIRCLE') {
          const dx = tA.x - tB.x;
          const dy = tA.y - tB.y;
          const rSum = cA.radius + cB.radius;
          return (dx * dx + dy * dy) < (rSum * rSum);
      }

      if (cA.shape === 'BOX' && cB.shape === 'BOX') {
          return (
              Math.abs(tA.x - tB.x) * 2 < (cA.width + cB.width) &&
              Math.abs(tA.y - tB.y) * 2 < (cA.height + cB.height)
          );
      }

      const isACircle = cA.shape === 'CIRCLE';
      const circleT = isACircle ? tA : tB;
      const circleC = isACircle ? cA : cB;
      const boxT = isACircle ? tB : tA;
      const boxC = isACircle ? cB : cA;

      const boxHalfW = boxC.width / 2;
      const boxHalfH = boxC.height / 2;

      const distX = Math.abs(circleT.x - boxT.x);
      const distY = Math.abs(circleT.y - boxT.y);

      if (distX > (boxHalfW + circleC.radius)) return false;
      if (distY > (boxHalfH + circleC.radius)) return false;

      if (distX <= boxHalfW) return true; 
      if (distY <= boxHalfH) return true;

      const dx = distX - boxHalfW;
      const dy = distY - boxHalfH;
      return (dx*dx + dy*dy <= (circleC.radius * circleC.radius));
  }

  teardown(): void {}
}
