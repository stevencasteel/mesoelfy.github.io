import { IGameSystem, IParticleSystem, IGameEventService, IPanelSystem } from '@/engine/interfaces';
import { UnifiedEventService } from '@/engine/signals/UnifiedEventService';
import { GameEvents } from '@/engine/signals/GameEvents';
import { FastEventType, FX_LOOKUP, FXCode, FLOAT_SCALAR } from '@/engine/signals/FastEventBus';
import { ShakeSystem } from './ShakeSystem';
import { TimeSystem } from './TimeSystem';
import { VFX_MANIFEST } from '@/engine/config/assets/VFXManifest';
import { ParticleShape } from '@/engine/ecs/types';
import { PanelId } from '@/engine/config/PanelConfig';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { GameStream } from '@/engine/state/GameStream';
import * as THREE from 'three';

const KILL_SHOCKWAVE_CONFIG: Record<string, { color: string; radius: number; intensity: number }> = {
  [EnemyTypes.AEGIS]: { color: '#00F0FF', radius: 13.5, intensity: 1.3 },
  [EnemyTypes.MITOSIS]: { color: '#B8FF00', radius: 11.5, intensity: 1.15 },
  [EnemyTypes.SPLICER]: { color: '#FF00AA', radius: 13.0, intensity: 1.28 },
  [EnemyTypes.LEECH]: { color: '#FF2A00', radius: 12.5, intensity: 1.25 },
  [EnemyTypes.BOSS_OVERLORD]: { color: '#FF003C', radius: 26.0, intensity: 1.5 },
};

const COMBO_KILL_COLORS: Record<string, string> = {
  [EnemyTypes.DRILLER]: '#9E4EFF',
  [EnemyTypes.HUNTER]: '#FF8C00',
  [EnemyTypes.KAMIKAZE]: '#FF003C',
  [EnemyTypes.MITOSIS_SHARD]: '#39FF14',
};

export class VFXSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private isPotato = false;
  private killCounter = 0;
  
  private tempColor = new THREE.Color();
  private white = new THREE.Color(0xffffff);

  constructor(
    private particleSystem: IParticleSystem,
    private shakeSystem: ShakeSystem,
    private events: IGameEventService, 
    private panelSystem: IPanelSystem,
    private timeSystem: TimeSystem
  ) {
    this.setupSubscriptions();
  }

  private setupSubscriptions() {
    this.unsubs.push(this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
        this.isPotato = p.graphicsMode === 'POTATO';
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.SPAWN_IMPACT, (p) => {
        this.spawnDynamicImpact(p.x, p.y, p.hexColor, p.angle);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.SPAWN_FX, (p) => {
        this.executeRecipe(p.type, p.x, p.y, p.angle);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ENEMY_DESTROYED, (p) => {
        this.killCounter += 1;
        this.executeRecipe('FLASH_CORE', p.x, p.y, 0);

        const eliteShock = KILL_SHOCKWAVE_CONFIG[p.type];
        if (eliteShock) {
            this.events.emit(GameEvents.SHOCKWAVE, {
                x: p.x,
                y: p.y,
                radius: eliteShock.radius,
                color: eliteShock.color,
                intensity: eliteShock.intensity,
            });
            return;
        }

        const combo = Math.floor(GameStream.get('COMBO'));
        if (this.killCounter % 5 === 0 || (combo >= 5 && combo % 5 === 0)) {
            this.events.emit(GameEvents.SHOCKWAVE, {
                x: p.x,
                y: p.y,
                radius: 11.0,
                color: COMBO_KILL_COLORS[p.type] ?? '#00F0FF',
                intensity: 1.1,
            });
        }
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_START, () => {
        this.killCounter = 0;
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        const x = p.x !== undefined ? p.x : this.getPanelX(p.id);
        this.executeRecipe('REBOOT_HEAL', x, 0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_DESTROYED, () => {
        this.shakeSystem.addTrauma(0.75);
        this.timeSystem.freeze(0.15);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_OVER, () => {
        this.killCounter = 0;
        this.shakeSystem.addTrauma(1.0);
        this.timeSystem.freeze(0.5);
    }));
    
    // FIX: Add global shake on manual restore
    this.unsubs.push(this.events.subscribe(GameEvents.UPGRADE_SELECTED, (p) => {
        if (p.option === 'RESTORE') {
            this.shakeSystem.addTrauma(0.3);
        }
    }));
  }

  update(_delta: number, _time: number): void {
      const unified = this.events as UnifiedEventService;
      if (unified && typeof unified.processFastEvents === 'function') {
          unified.processFastEvents((id, a1, a2, a3, a4) => {
              if (id === FastEventType.SPAWN_FX) {
                  const key = FX_LOOKUP[a1 as FXCode];
                  if (key) {
                      this.executeRecipe(
                          key, 
                          a2 / FLOAT_SCALAR, 
                          a3 / FLOAT_SCALAR, 
                          a4 / FLOAT_SCALAR
                      );
                  }
              }
              else if (id === FastEventType.CAM_SHAKE) {
                  this.shakeSystem.addTrauma(a1 / FLOAT_SCALAR);
              }
              else if (id === FastEventType.HIT_STOP) {
                  this.timeSystem.freeze(a1 / 1000); 
              }
          });
      }
  }

  private getPanelX(panelId: PanelId): number {
      const rect = this.panelSystem.getPanelRect(panelId);
      return rect ? rect.x : 0;
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
      this.killCounter = 0;
  }

  private spawnDynamicImpact(x: number, y: number, hexColor: string, impactAngle: number) {
      this.tempColor.set(hexColor);
      this.tempColor.lerp(this.white, 0.55); 
      const lightHex = '#' + this.tempColor.getHexString();
      
      const rawCount = this.randomRange(5, 8);
      const count = Math.max(2, Math.floor(rawCount * (this.isPotato ? 0.4 : 1.0)));
      
      for(let i=0; i<count; i++) {
          const side = Math.random() > 0.5 ? 1 : -1;
          const deflection = 0.35 + (Math.random() * 1.25);
          const angle = impactAngle + (side * deflection);
          
          const speed = this.randomRange(14, 28); 
          const vx = Math.cos(angle) * speed;
          const vy = Math.sin(angle) * speed;
          const life = this.randomRange(0.14, 0.32);
          
          const randC = Math.random();
          let finalColor = hexColor;
          let size = 1.1;

          if (randC > 0.72) {
              finalColor = '#FFFFFF';
              size = 0.95;
          } else if (randC > 0.35) {
              finalColor = lightHex;
              size = 1.3;
          }

          this.particleSystem.spawn(x, y, finalColor, vx, vy, life, size, ParticleShape.SQUARE); 
      }
  }

  private executeRecipe(key: string, x: number, y: number, angle: number = 0) {
      const recipe = VFX_MANIFEST[key];
      if (!recipe) return;

      const multiplier = this.isPotato ? 0.35 : 1.0;

      const rawCount = this.randomRange(recipe.count[0], recipe.count[1]);
      let count = Math.floor(rawCount * multiplier);
      if (rawCount > 0 && count === 0) count = 1;

      const offsetRadius = recipe.offsetRadius || 0;
      const isExplosion = key.startsWith('EXPLOSION_');

      for (let i = 0; i < count; i++) {
          const color =
            isExplosion && i < Math.ceil(count * 0.2)
              ? '#FFFFFF'
              : recipe.colors[Math.floor(Math.random() * recipe.colors.length)];
          const speed = this.randomRange(recipe.speed[0], recipe.speed[1]);
          const life = this.randomRange(recipe.life[0], recipe.life[1]);
          
          let size = 1.0;
          if (recipe.size) {
              size = this.randomRange(recipe.size[0], recipe.size[1]);
          }
          
          let vx = 0;
          let vy = 0;
          
          let spawnX = x;
          let spawnY = y;

          const isBackblast = recipe.omniChance && Math.random() < recipe.omniChance;
          const isDirectional = recipe.pattern === 'DIRECTIONAL';
          
          const finalSpeed = (isDirectional && isBackblast) ? speed * 0.65 : speed;
          const finalLife = (isDirectional && isBackblast) ? life * 0.85 : life;

          if (recipe.pattern === 'RADIAL') {
              const a = Math.random() * Math.PI * 2;
              vx = Math.cos(a) * finalSpeed;
              vy = Math.sin(a) * finalSpeed;
              
              if (offsetRadius > 0) {
                  spawnX += Math.cos(a) * offsetRadius;
                  spawnY += Math.sin(a) * offsetRadius;
              }
          } 
          else if (isDirectional) {
              let dir = angle + Math.PI; 
              let spread = recipe.spread || 0.5;

              if (isBackblast) {
                  dir += Math.PI; 
                  spread *= 1.5; 
              }

              const a = dir + (Math.random() - 0.5) * spread;
              vx = Math.cos(a) * finalSpeed;
              vy = Math.sin(a) * finalSpeed;
              
              if (offsetRadius > 0) {
                  spawnX += Math.cos(a) * offsetRadius;
                  spawnY += Math.sin(a) * offsetRadius;
              }
          }

          const shape = (recipe.shape === 1) ? ParticleShape.SQUARE : ParticleShape.CIRCLE;
          this.particleSystem.spawn(spawnX, spawnY, color, vx, vy, finalLife, size, shape);
      }
  }

  private randomRange(min: number, max: number) {
      return min + Math.random() * (max - min);
  }
}
