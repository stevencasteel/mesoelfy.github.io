import { IGameSystem, IEntityRegistry } from '@/engine/interfaces';
import { RenderBuffer } from '@/engine/graphics/RenderBuffer';
import { RenderOffset, RENDER_STRIDE } from '@/engine/graphics/RenderSchema';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { RenderModel } from '@/engine/ecs/components/RenderModel';
import { RenderTransform } from '@/engine/ecs/components/RenderTransform';
import { RenderEffect } from '@/engine/ecs/components/RenderEffect';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { Tag } from '@/engine/ecs/types';
import { MaterialFactory } from '@/engine/graphics/MaterialFactory';
import { Query } from '@/engine/ecs/Query';
import { MATERIAL_IDS } from '@/engine/config/AssetKeys';
import { GameStream } from '@/engine/state/GameStream';
import { WorldFX } from '@/engine/graphics/WorldFX';
import * as THREE from 'three';

const axisY = new THREE.Vector3(0, 1, 0); 
const axisZ = new THREE.Vector3(0, 0, 1); 
const qSpin = new THREE.Quaternion();
const qAim = new THREE.Quaternion();
const qFinal = new THREE.Quaternion();

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Phase 3 SYSTEM_MELTDOWN: the boss renders this much larger once fully transformed.
 * Round 4: capped at 1.25x so the whole fractured silhouette stays inside the arena.
 */
const BOSS_PHASE3_SCALE = 0.25;

/**
 * HIT FLASH (Round 4 colour grammar): a struck body flares over-bright in ITS OWN hue (never a
 * pure-white silhouette). The body shaders detect the flash from the instance colour intensity
 * (> ~1.05) and recover the hue by normalising, so the target keeps the hue + a little white.
 */
const FLASH_HUE_GAIN = 2.7;
const FLASH_WHITE = 0.22;

const lerpAngle = (a: number, b: number, t: number) => {
    const diff = b - a;
    // Normalize diff to -PI to +PI
    const d = ((diff % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    return a + d * t;
};

export class RenderSystem implements IGameSystem {
  // CACHED QUERY
  private renderQuery = new Query({ 
      all: [ComponentType.Transform, ComponentType.RenderModel] 
  });
  private compositeKeyCache = new Map<string, Map<string, string>>();
  private bossPhase3 = 0;

  constructor(private registry: IEntityRegistry) {}

  private getCompositeKey(geometryId: string, materialId: string): string {
    let byMat = this.compositeKeyCache.get(geometryId);
    if (!byMat) {
      byMat = new Map<string, string>();
      this.compositeKeyCache.set(geometryId, byMat);
    }
    let key = byMat.get(materialId);
    if (key === undefined) {
      key = `${geometryId}|${materialId}`;
      byMat.set(materialId, key);
    }
    return key;
  }

  update(delta: number, time: number, alpha: number = 1.0): void {
    MaterialFactory.updateUniforms(time);
    this.updateBossPhaseVisuals(delta);
    RenderBuffer.reset();
    WorldFX.beginFrame();

    // Use cached query
    const entities = this.registry.query(this.renderQuery);
    let hostiles = 0;

    for (const entity of entities) {
      if (!entity.active) continue;

      const transform = entity.getComponent<TransformData>(ComponentType.Transform);
      const model = entity.getComponent<RenderModel>(ComponentType.RenderModel);
      const visual = entity.getComponent<RenderTransform>(ComponentType.RenderTransform);
      const effect = entity.getComponent<RenderEffect>(ComponentType.RenderEffect);

      if (!transform || !model) continue;
      if (entity.hasTag(Tag.ENEMY)) hostiles++;

      const key = this.getCompositeKey(model.geometryId, model.materialId);
      const group = RenderBuffer.getGroup(key);
      const idx = group.count * RENDER_STRIDE;
      
      RenderBuffer.ensureCapacity(group, idx + RENDER_STRIDE);

      // --- 1. Position (Interpolated) ---
      let vx = lerp(transform.prevX, transform.x, alpha);
      let vy = lerp(transform.prevY, transform.y, alpha);
      const vz = visual ? visual.offsetZ : 0;
      
      if (effect && effect.shudder > 0) {
          const shake = effect.shudder * 0.2; 
          vx += (Math.random() - 0.5) * shake;
          vy += (Math.random() - 0.5) * shake;
      }

      if (visual) {
          vx += visual.offsetX;
          vy += visual.offsetY;
      }

      // --- 2. Scale (Interpolated) ---
      const baseScale = lerp(transform.prevScale, transform.scale, alpha);
      
      let sX = baseScale;
      let sY = baseScale;
      let sZ = baseScale;

      if (visual) {
          sX *= visual.scale * visual.baseScaleX * visual.dynamicScaleX;
          sY *= visual.scale * visual.baseScaleY * visual.dynamicScaleY;
          sZ *= visual.scale * visual.baseScaleZ * visual.dynamicScaleZ;
      }

      // --- 3. Rotation (Interpolated) ---
      const visRot = visual ? visual.rotation : 0;
      
      // Interpolate physics rotation to avoid snapping
      let physicsRot = lerpAngle(transform.prevRotation, transform.rotation, alpha);

      // Projectiles are aimed along their CURRENT velocity (homing / spiralling shots included)
      // so needle bolts and hostile orb tails always point where the shot is going. The speed
      // rides in the (unused, flat-quad) Z scale for the projectile shaders' tail length.
      if (entity.hasTag(Tag.PROJECTILE)) {
          const motion = entity.getComponent<MotionData>(ComponentType.Motion);
          if (motion) {
              const speedSq = motion.vx * motion.vx + motion.vy * motion.vy;
              if (speedSq > 0.0025) {
                  physicsRot = Math.atan2(motion.vy, motion.vx);
                  sZ = Math.sqrt(speedSq);
              } else {
                  sZ = 0;
              }
          }
      } else if (this.bossPhase3 > 0 && model.materialId === MATERIAL_IDS.BOSS_CORE) {
          // SYSTEM_MELTDOWN: the transformed boss swells to dominate the arena
          const grow = 1 + BOSS_PHASE3_SCALE * this.bossPhase3;
          sX *= grow;
          sY *= grow;
          sZ *= grow;
      }

      qSpin.setFromAxisAngle(axisY, visRot);
      qAim.setFromAxisAngle(axisZ, physicsRot - Math.PI/2);
      qFinal.copy(qAim).multiply(qSpin);

      // --- 4. Color ---
      let r = model.r;
      let g = model.g;
      let b = model.b;

      if (effect && effect.flash > 0) {
          const t = effect.flash;
          const peak = Math.max(r, g, b, 0.001);
          const k = FLASH_HUE_GAIN / peak;
          r = r + (r * k + FLASH_WHITE - r) * t;
          g = g + (g * k + FLASH_WHITE - g) * t;
          b = b + (b * k + FLASH_WHITE - b) * t;
      }

      // --- 5. Pack Buffer ---
      const buf = group.buffer;
      buf[idx + RenderOffset.POSITION_X] = vx;
      buf[idx + RenderOffset.POSITION_Y] = vy;
      buf[idx + RenderOffset.POSITION_Z] = vz;
      
      buf[idx + RenderOffset.ROTATION_X] = qFinal.x;
      buf[idx + RenderOffset.ROTATION_Y] = qFinal.y;
      buf[idx + RenderOffset.ROTATION_Z] = qFinal.z;
      buf[idx + RenderOffset.ROTATION_W] = qFinal.w;
      
      buf[idx + RenderOffset.SCALE_X] = sX;
      buf[idx + RenderOffset.SCALE_Y] = sY;
      buf[idx + RenderOffset.SCALE_Z] = sZ;
      
      buf[idx + RenderOffset.COLOR_R] = r;
      buf[idx + RenderOffset.COLOR_G] = g;
      buf[idx + RenderOffset.COLOR_B] = b;
      
      buf[idx + RenderOffset.SPAWN_PROGRESS] = effect ? effect.spawnProgress : 1.0;

      group.count++;

      // Publish the boss pose for world reactions (floor gravity well, beam emitter clearance)
      if (model.materialId === MATERIAL_IDS.BOSS_CORE) {
        WorldFX.setBoss(vx, vy, Math.max(sX, sY));
      }
    }
    WorldFX.hostileCount = hostiles;
    WorldFX.endFrame();
  }

  /**
   * Phase 3 SYSTEM_MELTDOWN transform: eases the boss shader's uPhase3 uniform towards
   * 1 while BOSS_PHASE >= 3 (fractured shell, white-hot core, molten hue shift).
   */
  private updateBossPhaseVisuals(delta: number) {
    const bossMat = MaterialFactory.get(MATERIAL_IDS.BOSS_CORE);
    const uniform = bossMat?.uniforms.uPhase3;
    if (!uniform) return;
    const target = GameStream.get('BOSS_PHASE') >= 3 ? 1 : 0;
    const dt = Math.min(Math.max(delta, 0), 0.25);
    this.bossPhase3 += (target - this.bossPhase3) * Math.min(1, dt * 2.2);
    if (Math.abs(target - this.bossPhase3) < 0.001) this.bossPhase3 = target;
    uniform.value = this.bossPhase3;
  }

  teardown(): void {
    RenderBuffer.reset();
    WorldFX.reset();
    this.bossPhase3 = 0;
  }
}
