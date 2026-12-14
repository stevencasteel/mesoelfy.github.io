import { IGameSystem, IEntityRegistry, IGameEventService, IAudioService, IFastEventService } from '@/engine/interfaces';
import { Entity } from '@/engine/ecs/Entity';
import { ColliderData } from '@/engine/ecs/components/ColliderData';
import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';
import { CollisionMatrix } from '@/engine/handlers/combat/CollisionMatrix';
import { CombatContext } from '@/engine/handlers/combat/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { GameEvents } from '@/engine/signals/GameEvents';
import { VFXKey } from '@/engine/config/AssetKeys';
import { getFXCode, getSoundCode, FXCode, SoundCode } from '@/engine/signals/FastEventBus';
import { ENEMIES } from '@/engine/config/defs/Enemies';

const ENEMY_TYPE_SET = new Set<string>(Object.values(EnemyTypes));

const toHexChannel = (c: number) => Math.floor(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0');

export class CombatSystem implements IGameSystem {
  private combatContext: CombatContext;

  constructor(
    private registry: IEntityRegistry,
    private events: IGameEventService, 
    private fastBus: IFastEventService, 
    private audio: IAudioService
  ) {
    this.combatContext = {
      damagePlayer: (amount) => {
        this.events.emit(GameEvents.PLAYER_HIT, { damage: amount });
      },
      damagePanel: (id, amount, options) => {
        this.events.emit(GameEvents.CMD_DAMAGE_PANEL, { id, amount, options });
      },
      destroyEntity: (entity, fx, angle) => this.destroyEntity(entity, fx, angle),
      spawnFX: (type, x, y) => {
        const code = getFXCode(type);
        if (code !== FXCode.NONE) this.fastBus.spawnFX(code, x, y, 0);
        else this.events.emit(GameEvents.SPAWN_FX, { type: type as VFXKey, x, y, angle: 0 });
      },
      spawnImpact: (x, y, r, g, b, angle) => {
        const hexColor = `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`;
        this.events.emit(GameEvents.SPAWN_IMPACT, { x, y, hexColor, angle });
      },
      playAudio: (key) => {
        const code = getSoundCode(key);
        if (code !== SoundCode.NONE) this.fastBus.playSound(code, 0);
        else this.events.emit(GameEvents.PLAY_SOUND, { key });
      },
      playSpatialAudio: (key, x) => {
        const code = getSoundCode(key);
        if (code !== SoundCode.NONE) this.fastBus.playSound(code, x);
        else this.events.emit(GameEvents.PLAY_SOUND, { key, x });
      },
      addTrauma: (amount) => this.fastBus.camShake(amount),
      flashEntity: (id) => this.fastBus.flashEntity(id)
    };
  }

  update(delta: number, time: number): void {}

  public resolveCollision(e1: Entity, e2: Entity) {
      const col1 = e1.getComponent<ColliderData>(ComponentType.Collider);
      const col2 = e2.getComponent<ColliderData>(ComponentType.Collider);
      if (!col1 || !col2) return;

      const handler = CollisionMatrix.getHandler(col1.layer, col2.layer);
      if (!handler) return;

      let a = e1, b = e2;
      if (col1.layer > col2.layer) {
          a = e2; b = e1;
      }

      handler(a, b, this.combatContext);
  }

  private destroyEntity(entity: Entity, fx?: string, impactAngle?: number) {
      const transform = entity.getComponent<TransformData>(ComponentType.Transform);
      const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
      
      if (identity && transform) {
          const isEnemy = ENEMY_TYPE_SET.has(identity.variant);
          if (isEnemy && identity.variant !== EnemyTypes.DAEMON) {
              this.events.emit(GameEvents.ENEMY_DESTROYED, { 
                  id: entity.id as number, 
                  x: transform.x, 
                  y: transform.y, 
                  type: identity.variant 
              });
          }
      }

      this.registry.destroyEntity(entity.id);
      
      if (transform) {
          let finalFX = fx;
          const angleToUse = impactAngle || 0;
          
          if (identity) {
              const def = ENEMIES[identity.variant as EnemyType];
              if (def) {
                  // If it's a defined enemy, ALWAYS use its death effect over the generic fallback
                  finalFX = (impactAngle !== undefined && def.deathFXDir) ? def.deathFXDir : (def.deathFX || fx);
              }
          }
          
          if (finalFX) {
              const code = getFXCode(finalFX);
              if (code !== FXCode.NONE) this.fastBus.spawnFX(code, transform.x, transform.y, angleToUse);
              else this.events.emit(GameEvents.SPAWN_FX, { type: finalFX as VFXKey, x: transform.x, y: transform.y, angle: angleToUse });
          }
      }
  }

  teardown(): void {}
}
