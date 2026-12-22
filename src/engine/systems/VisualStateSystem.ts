import { IGameSystem, IEntityRegistry, IInteractionSystem, IVitalsRead, IGameEventService } from '@/engine/interfaces';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { AutoRotate } from '@/engine/ecs/components/AutoRotate';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { VISUAL_CONFIG } from '@/engine/config/VisualConfig';
import { Query } from '@/engine/ecs/Query';
import { Tag } from '@/engine/ecs/types';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { PanelId } from '@/engine/config/PanelConfig';
import { UnifiedEventService } from '@/engine/signals/UnifiedEventService';
import { FastEventType } from '@/engine/signals/FastEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { Entity } from '@/engine/ecs/Entity';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { EnemyTypes } from '@/engine/config/Identifiers';
import * as THREE from 'three';

const BOSS_SPARK_INTERVAL = 0.07;

export class VisualStateSystem implements IGameSystem {
  private bossSparkCooldown = 0;
  private effectQuery = new Query({ all: [ComponentType.RenderEffect] });
  private rotateQuery = new Query({ all: [ComponentType.RenderTransform] });

  private isZenMode = false;
  private unsubs: (() => void)[] = [];

  constructor(
    private registry: IEntityRegistry,
    private vitals: IVitalsRead,
    private interactionSystem: IInteractionSystem,
    private events: IGameEventService
  ) {
      this.unsubs.push(this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
          this.isZenMode = p.isZenMode;
      }));
  }

  update(delta: number, _time: number): void {
    const RENDER_CFG = VISUAL_CONFIG.RENDER;
    const SPAWN_CFG = VISUAL_CONFIG.SPAWN;

    const unified = this.events as UnifiedEventService;
    if (unified && typeof unified.processFastEvents === 'function') {
        unified.processFastEvents((id, a1) => {
            if (id === FastEventType.ENTITY_FLASH) {
                const entity = this.registry.getEntity(a1);
                if (entity) {
                    const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect);
                    if (effect) effect.flash = 1.0; 
                    if (this.bossSparkCooldown <= 0) this.emitBossHitSparks(entity);
                }
            }
        });
    }

    if (this.bossSparkCooldown > 0) this.bossSparkCooldown -= delta;

    const isDead = this.vitals.playerHealth <= 0;
    const interactState = this.interactionSystem.repairState;
    const hoverId = this.interactionSystem.hoveringPanelId;

    const effectEntities = this.registry.query(this.effectQuery);
    for (const entity of effectEntities) {
      if (!entity.active) continue;
      const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect)!;
      const render = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
      
      if (effect.flash > 0) {
        effect.flash = Math.max(0, effect.flash - (delta * RENDER_CFG.FLASH_DECAY));
      }
      if (effect.shudder > 0) {
        effect.shudder = Math.max(0, effect.shudder - (delta * RENDER_CFG.SHUDDER_DECAY));
      }
      if (effect.spawnProgress < 1.0 && effect.spawnVelocity > 0) {
        effect.spawnProgress = Math.min(1.0, effect.spawnProgress + (effect.spawnVelocity * delta));
        
        if (render) {
            const scaleCurve = effect.spawnProgress; 
            render.rotation += (1.0 - scaleCurve) * SPAWN_CFG.ROTATION_SPEED * delta;
        }
      }
      if (effect.spawnProgress >= 1.0) {
        const aiState = entity.getComponent<AIStateData>(ComponentType.State);
        const targetSquash = (aiState && aiState.current === AI_STATE.CHARGING) ? 1.0 : 0.0;
        effect.squashFactor = THREE.MathUtils.lerp(effect.squashFactor, targetSquash, delta * 8.0);
      }
    }

    const rotateEntities = this.registry.query(this.rotateQuery);
    for (const entity of rotateEntities) {
      if (!entity.active) continue;
      const render = entity.getComponent<RenderTransform>(ComponentType.RenderTransform)!;
      const rotate = entity.getComponent<AutoRotate>(ComponentType.AutoRotate);
      
      if (rotate) {
        render.rotation += rotate.speed * delta;
      }

      if (entity.hasTag(Tag.PLAYER) && !entity.hasTag(Tag.PROJECTILE)) {
        let spinSpeed = 0.02; 
        if (this.isZenMode) spinSpeed = -0.03;
        else if (isDead) spinSpeed = interactState === 'REBOOTING' ? -0.3 : 1.5;
        else if (interactState === 'HEALING' || interactState === 'REBOOTING') {
          const isSelf = hoverId === PanelId.IDENTITY;
          spinSpeed = isSelf ? -0.4 : -0.24;
        }
        render.rotation += spinSpeed * (delta * 60); 
      }
    }
  }

  /**
   * Boss hit feedback: sparks spray off the armour rim on the side facing the shooter
   * (plus a tiny flash ring from the recipe). Throttled so sustained fire stays readable.
   */
  private emitBossHitSparks(entity: Entity) {
    const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
    if (identity?.variant !== EnemyTypes.BOSS_OVERLORD) return;
    const t = entity.getComponent<TransformData>(ComponentType.Transform);
    if (!t) return;

    let px = t.x;
    let py = t.y - 6;
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant !== 'PLAYER') continue;
      const pt = p.getComponent<TransformData>(ComponentType.Transform);
      if (pt) {
        px = pt.x;
        py = pt.y;
      }
      break;
    }

    const dx = px - t.x;
    const dy = py - t.y;
    const dist = Math.hypot(dx, dy) || 1;
    const jitter = (Math.random() - 0.5) * 1.1;
    const toShooter = Math.atan2(dy, dx) + jitter;
    const rimR = Math.min(2.8, dist * 0.8);
    this.bossSparkCooldown = BOSS_SPARK_INTERVAL;
    this.events.emit(GameEvents.SPAWN_FX, {
      type: 'BOSS_HIT_SPARKS',
      x: t.x + Math.cos(toShooter) * rimR,
      y: t.y + Math.sin(toShooter) * rimR,
      // VFX DIRECTIONAL recipes spray along (angle + PI): point back at the shooter
      angle: toShooter + Math.PI,
    });
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
  }
}
