import { IGameSystem, IEntitySpawner, IPanelSystem, IParticleSystem, IEntityRegistry, IAudioService, IGameEventService, IWeaponStateRead } from '@/engine/interfaces';
import { Entity } from '@/engine/ecs/Entity';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { ProjectileData } from '@/engine/ecs/components/ProjectileData';
import { OrbitalData } from '@/engine/ecs/components/OrbitalData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { MotionData } from '@/engine/ecs/components/MotionData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { EnemyTypes, WeaponIDs, ArchetypeID } from '@/engine/config/Identifiers';
import { WEAPONS } from '@/engine/config/defs/Weapons';
import { GameEvents } from '@/engine/signals/GameEvents';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { ConfigService } from '@/engine/services/ConfigService';
import { AIRegistry } from '@/engine/handlers/ai/AIRegistry';
import { AIContext } from '@/engine/handlers/ai/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { Faction, Tag } from '@/engine/ecs/types';
import { VFXKey } from '@/engine/config/AssetKeys';
import { Query } from '@/engine/ecs/Query';
import { HealthSystem } from './HealthSystem';
import type { WaveSystem } from './WaveSystem';
import { ServiceLocator } from '@/engine/services/ServiceLocator';

export class BehaviorSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private behaviorQuery = new Query({ all: [ComponentType.Identity] });
  private aiContext: AIContext;
  private cachedEnemies: Entity[] = [];
  private cachedPlayerPos: { x: number; y: number } | null = null;
  private playerPosBuffer = { x: 0, y: 0 };

  constructor(
    private registry: IEntityRegistry,
    private spawner: IEntitySpawner,
    private config: typeof ConfigService,
    private panelSystem: IPanelSystem,
    private particleSystem: IParticleSystem,
    private audio: IAudioService,
    private events: IGameEventService,
    private weaponState: IWeaponStateRead
  ) {
    this.aiContext = {
      delta: 0,
      time: 0,
      mercy: 0,
      spawnProjectile: (x, y, vx, vy, damage, configId, ownerId) => {
        const finalConfig = (configId as ArchetypeID) || (damage ? WeaponIDs.DAEMON_ORB : WeaponIDs.ENEMY_HUNTER);
        const weaponDef = WEAPONS[finalConfig];
        const isFriendly = weaponDef
          ? weaponDef.tags.includes(Tag.PLAYER) && !weaponDef.tags.includes(Tag.ENEMY)
          : Boolean(damage);

        let bullet: Entity;
        if (isFriendly) {
          const dmg = damage ?? weaponDef?.damage ?? 20;
          const life = weaponDef?.life ?? 2.0;
          bullet = this.spawner.spawnProjectile(x, y, vx, vy, Faction.FRIENDLY, life, dmg, finalConfig, ownerId);
          bullet.addComponent(new IdentityData('DAEMON_SHOT'));
          this.registry.updateCache(bullet);
        } else {
          const dmg = damage ?? weaponDef?.damage ?? 4;
          const life = weaponDef?.life ?? 4.0;
          bullet = this.spawner.spawnProjectile(x, y, vx, vy, Faction.HOSTILE, life, dmg, finalConfig, ownerId);
          if (finalConfig === WeaponIDs.BOSS_ORB_SOLID) {
            const hp = bullet.getComponent<HealthData>(ComponentType.Health);
            if (hp) {
              hp.max = 9999;
              hp.current = 9999;
            }
          }
        }
        if (ownerId !== undefined) {
          const proj = bullet.getComponent<ProjectileData>(ComponentType.Projectile);
          if (proj) proj.ownerId = ownerId;
        }
        return bullet;
      },
      spawnFX: (type, x, y, angle) => {
        this.events.emit(GameEvents.SPAWN_FX, { type: type as VFXKey, x, y, angle: angle || 0 });
      },
      spawnParticle: (x, y, color, vx, vy, life, size) => {
        this.particleSystem.spawn(x, y, color, vx, vy, life, size, 1);
      },
      damagePanel: (id, amount, options) => this.panelSystem.damagePanel(id, amount, options),
      getPanelRect: (id) => this.panelSystem.getPanelRect(id),
      getAllPanelRects: () => this.panelSystem.getAllPanels(),
      getPanelStress: (id) => this.panelSystem.getPanelStress(id),
      playSound: (key, x) => {
        this.events.emit(GameEvents.PLAY_SOUND, { key, x });
      },
      getUpgradeLevel: (key) => {
        const ws = this.weaponState.getWeaponState();
        if (key === 'SPITTER_GIRTH') return ws.spitter.girthLevel;
        if (key === 'SPITTER_DAMAGE') return ws.spitter.damageLevel;
        if (key === 'SPITTER_RATE') return ws.spitter.rateLevel;
        if (key === 'SNIFFER_CAPACITY') return ws.sniffer.capacityLevel;
        if (key === 'SNIFFER_DAMAGE') return ws.sniffer.damageLevel;
        if (key === 'SNIFFER_RATE') return ws.sniffer.rateLevel;
        return 0;
      },
      getEntity: (id) => this.registry.getEntity(id),
      getAllEnemies: () => this.cachedEnemies,
      getPlayerPos: () => this.cachedPlayerPos,
      damagePlayer: (dmg) => {
        // Beams / slams / AoE respect the same i-frame window as contact & bullets
        if (HealthSystem.isPlayerShielded()) return;
        this.events.emit(GameEvents.PLAYER_HIT, { damage: dmg });
      },
      spawnEnemy: (type, x, y) => this.spawner.spawnEnemy(type as ArchetypeID, x, y),
      spawnEnemyTelegraphed: (type, x, y) => {
        const director = this.getStageDirector();
        if (!director || !director.requestTelegraphedSpawn(type as ArchetypeID, x, y)) {
          this.spawner.spawnEnemy(type as ArchetypeID, x, y);
        }
      },
      emitEvent: (ev, payload) => {
        this.events.emit(ev, payload);
      },
      config: this.config
    };

    this.unsubs.push(events.subscribe(GameEvents.SPAWN_DAEMON, () => {
      const e = this.spawner.spawnEnemy(EnemyTypes.DAEMON, 0, 0);
      const orbital = e.getComponent<OrbitalData>(ComponentType.Orbital);
      if (orbital) {
        orbital.radius = 4.0;
        orbital.speed = 1.5 + Math.random() * 1.0;
        orbital.angle = Math.random() * Math.PI * 2;
      }
    }));
  }

  private stageDirector: WaveSystem | null = null;

  private getStageDirector(): WaveSystem | null {
    if (this.stageDirector) return this.stageDirector;
    try {
      this.stageDirector = ServiceLocator.getSystem<WaveSystem>('WaveSystem');
    } catch {
      this.stageDirector = null;
    }
    return this.stageDirector;
  }

  private refreshCaches(): void {
    this.cachedEnemies.length = 0;
    for (const e of this.registry.getByTag(Tag.ENEMY)) {
      if (e.active && !e.hasTag(Tag.PROJECTILE)) {
        this.cachedEnemies.push(e);
      }
    }

    this.cachedPlayerPos = null;
    for (const p of this.registry.getByTag(Tag.PLAYER)) {
      if (!p.active) continue;
      const id = p.getComponent<IdentityData>(ComponentType.Identity);
      if (id?.variant !== 'PLAYER') continue;
      const t = p.getComponent<TransformData>(ComponentType.Transform);
      if (t) {
        this.playerPosBuffer.x = t.x;
        this.playerPosBuffer.y = t.y;
        this.cachedPlayerPos = this.playerPosBuffer;
        break;
      }
    }
  }

  update(delta: number, time: number): void {
    TelegraphBuffer.clearFrame();

    this.aiContext.delta = delta;
    this.aiContext.time = time;
    this.aiContext.mercy = HealthSystem.getThreatMercy();
    this.refreshCaches();

    const entities = this.registry.query(this.behaviorQuery);
    for (const entity of entities) {
      if (!entity.active) continue;
      const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
      if (!identity) continue;
      const behavior = AIRegistry.get(identity.variant);
      if (!behavior) continue;

      const state = entity.getComponent<AIStateData>(ComponentType.State);
      if (state && (state.data.stunTimer ?? 0) > 0) {
        state.data.stunTimer = Math.max(0, (state.data.stunTimer ?? 0) - delta);
        const motion = entity.getComponent<MotionData>(ComponentType.Motion);
        if (motion) {
          const damp = Math.max(0, 1 - delta * 8);
          motion.vx *= damp;
          motion.vy *= damp;
        }
        const transform = entity.getComponent<TransformData>(ComponentType.Transform);
        if (transform) {
          transform.rotation += (Math.random() - 0.5) * 28 * delta;
        }
        continue;
      }

      behavior.update(entity, this.aiContext);
    }
  }

  teardown(): void {
    TelegraphBuffer.clearFrame();
    this.unsubs.forEach(u => u());
    this.unsubs = [];
  }
}
