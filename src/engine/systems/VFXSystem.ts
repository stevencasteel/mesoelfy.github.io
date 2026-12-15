import { IGameSystem, IParticleSystem, IGameEventService, IPanelSystem } from '@/engine/interfaces';
import { UnifiedEventService } from '@/engine/signals/UnifiedEventService';
import { GameEvents } from '@/engine/signals/GameEvents';
import { FastEventType, FX_LOOKUP, FXCode, FLOAT_SCALAR } from '@/engine/signals/FastEventBus';
import { ShakeSystem } from './ShakeSystem';
import { TimeSystem } from './TimeSystem';
import {
  ParticleSystem,
  PARTICLE_SHAPE_EMBER,
  RING_STYLE_FLASH,
  RING_STYLE_SHOCK,
} from './ParticleSystem';
import { VFX_MANIFEST, VFXRecipe } from '@/engine/config/assets/VFXManifest';
import { ParticleShape } from '@/engine/ecs/types';
import { PanelId } from '@/engine/config/PanelConfig';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { PALETTE } from '@/engine/config/Palette';
import { GameStream } from '@/engine/state/GameStream';
import { hexToPacked, packedR, packedG, packedB } from '@/engine/graphics/ColorUtils';

const KILL_SHOCKWAVE_CONFIG: Record<string, { color: string; radius: number; intensity: number }> = {
  [EnemyTypes.AEGIS]: { color: PALETTE.COBALT.PRIMARY, radius: 13.5, intensity: 1.3 },
  [EnemyTypes.MITOSIS]: { color: '#B8FF00', radius: 11.5, intensity: 1.15 },
  [EnemyTypes.SPLICER]: { color: '#FF00AA', radius: 13.0, intensity: 1.28 },
  [EnemyTypes.LEECH]: { color: '#FF2A00', radius: 12.5, intensity: 1.25 },
  [EnemyTypes.BOSS_OVERLORD]: { color: '#FF003C', radius: 26.0, intensity: 1.5 },
};

/** Body colour per enemy type for kill rings / combo shockwaves (cyan never used: reserved). */
const ENEMY_FX_COLOR: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const def of Object.values(ENEMIES)) {
    map[def.id] = def.visual.color;
  }
  map[EnemyTypes.AEGIS] = PALETTE.COBALT.PRIMARY;
  map[EnemyTypes.DRILLER] = '#9E4EFF';
  return map;
})();

// World-space radius of the in-world shockwave ring relative to the floor-ripple radius
const SHOCK_RING_SCALE = 0.42;

export class VFXSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private isPotato = false;
  private killCounter = 0;

  constructor(
    private particleSystem: IParticleSystem,
    private shakeSystem: ShakeSystem,
    private events: IGameEventService,
    private panelSystem: IPanelSystem,
    private timeSystem: TimeSystem
  ) {
    this.setupSubscriptions();
  }

  private get rings(): ParticleSystem | null {
    return this.particleSystem instanceof ParticleSystem ? this.particleSystem : null;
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

    // In-world counterpart of the floor ripple: a crisp expanding shock ring
    this.unsubs.push(this.events.subscribe(GameEvents.SHOCKWAVE, (p) => {
        const sys = this.rings;
        if (!sys) return;
        const radius = Math.max(3.5, Math.min(14, (p.radius || 10) * SHOCK_RING_SCALE));
        const intensity = p.intensity ?? 1.0;
        sys.spawnRing(p.x, p.y, p.color || '#FFFFFF', radius, 0.45 + radius * 0.025, 0.05 + 0.02 * intensity, RING_STYLE_SHOCK);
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
                color: ENEMY_FX_COLOR[p.type] ?? '#FFFFFF',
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

  /**
   * Bullet impact chips: small, short-lived and tinted by the projectile colour
   * (lightened), so hit debris never reads as a fresh player bolt.
   */
  private spawnDynamicImpact(x: number, y: number, hexColor: string, impactAngle: number) {
      const packed = hexToPacked(hexColor);
      const r = packedR(packed);
      const g = packedG(packed);
      const b = packedB(packed);

      const rawCount = this.randomRange(5, 8);
      const count = Math.max(2, Math.floor(rawCount * (this.isPotato ? 0.4 : 1.0)));

      for (let i = 0; i < count; i++) {
          const side = Math.random() > 0.5 ? 1 : -1;
          const deflection = 0.35 + (Math.random() * 1.25);
          const angle = impactAngle + (side * deflection);

          const speed = this.randomRange(10, 22);
          const vx = Math.cos(angle) * speed;
          const vy = Math.sin(angle) * speed;
          const life = this.randomRange(0.1, 0.22);

          const tint = Math.random() * 0.6;
          this.spawnRGB(
              x, y,
              r + (1 - r) * tint, g + (1 - g) * tint, b + (1 - b) * tint,
              vx, vy, life, 0.6 + Math.random() * 0.3,
              Math.random() > 0.5 ? ParticleShape.SQUARE : PARTICLE_SHAPE_EMBER
          );
      }
  }

  private spawnRGB(
      x: number, y: number, r: number, g: number, b: number,
      vx: number, vy: number, life: number, size: number, shape: number
  ) {
      const sys = this.rings;
      if (sys) {
          sys.spawnRGB(x, y, r, g, b, vx, vy, life, size, shape);
      }
  }

  /** Spawn by hex colour; supports the extended particle shapes on the concrete system. */
  private spawnHex(
      x: number, y: number, color: string,
      vx: number, vy: number, life: number, size: number, shape: number
  ) {
      const sys = this.rings;
      if (sys) sys.spawn(x, y, color, vx, vy, life, size, shape);
      else this.particleSystem.spawn(x, y, color, vx, vy, life, size, shape as ParticleShape);
  }

  private executeRecipe(key: string, x: number, y: number, angle: number = 0) {
      const recipe: VFXRecipe | undefined = VFX_MANIFEST[key];
      if (!recipe) return;

      const multiplier = this.isPotato ? 0.35 : 1.0;

      const rawCount = this.randomRange(recipe.count[0], recipe.count[1]);
      let count = Math.floor(rawCount * multiplier);
      if (rawCount > 0 && count === 0) count = 1;

      const offsetRadius = recipe.offsetRadius || 0;
      const isDirectional = recipe.pattern === 'DIRECTIONAL';
      const shape: number = (recipe.shape === 1) ? ParticleShape.SQUARE : (recipe.shape ?? ParticleShape.CIRCLE);

      for (let i = 0; i < count; i++) {
          const color = recipe.colors[Math.floor(Math.random() * recipe.colors.length)];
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

          this.spawnHex(spawnX, spawnY, color, vx, vy, finalLife, size, shape);
      }

      // Cooling embers: slow drifting debris dots for Geometry Wars density
      if (recipe.embers) {
          const emberCount = Math.floor(this.randomRange(recipe.embers[0], recipe.embers[1]) * multiplier);
          for (let i = 0; i < emberCount; i++) {
              const color = recipe.colors[Math.floor(Math.random() * recipe.colors.length)];
              const a = Math.random() * Math.PI * 2;
              const s = this.randomRange(2, 10);
              this.spawnHex(
                  x, y, color,
                  Math.cos(a) * s, Math.sin(a) * s,
                  this.randomRange(0.45, 1.0),
                  this.randomRange(0.45, 0.8),
                  PARTICLE_SHAPE_EMBER
              );
          }
      }

      // Brief soft bloom at the origin
      if (recipe.glow && !this.isPotato) {
          const glowColor = recipe.colors[0];
          for (let i = 0; i < recipe.glow; i++) {
              this.spawnHex(
                  x + (Math.random() - 0.5) * 0.4, y + (Math.random() - 0.5) * 0.4,
                  glowColor, 0, 0,
                  this.randomRange(0.14, 0.24),
                  this.randomRange(2.6, 3.8),
                  ParticleShape.CIRCLE
              );
          }
      }

      // Flash ring
      const ring = recipe.ring;
      const sys = this.rings;
      if (ring && sys) {
          sys.spawnRing(
              x, y,
              ring.color ?? recipe.colors[0],
              ring.radius,
              ring.life,
              ring.thickness ?? 0.1,
              ring.style ?? RING_STYLE_FLASH
          );
      }
  }

  private randomRange(min: number, max: number) {
      return min + Math.random() * (max - min);
  }
}
