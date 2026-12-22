import { IGameSystem, IEntityRegistry } from '@/engine/interfaces';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { OrbitalData } from '@/engine/ecs/components/OrbitalData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { Query } from '@/engine/ecs/Query';

export class OrbitalSystem implements IGameSystem {
  private orbitalQuery = new Query({ all: [ComponentType.Orbital, ComponentType.Transform] });

  constructor(private registry: IEntityRegistry) {}

  update(delta: number, _time: number): void {
    let player = null;
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant === 'PLAYER') {
        player = p;
        break;
      }
    }

    if (!player) return;

    const pPos = player.getComponent<TransformData>(ComponentType.Transform);
    if (!pPos) return;

    const orbitals = this.registry.query(this.orbitalQuery);
    for (const entity of orbitals) {
        if (!entity.active) continue;
        
        const orb = entity.getComponent<OrbitalData>(ComponentType.Orbital);
        const transform = entity.getComponent<TransformData>(ComponentType.Transform);

        if (!orb || !transform) continue;

        if (orb.active) {
            orb.angle += orb.speed * delta;
        }

        transform.x = pPos.x + Math.cos(orb.angle) * orb.radius;
        transform.y = pPos.y + Math.sin(orb.angle) * orb.radius;
    }
  }

  teardown(): void {}
}
