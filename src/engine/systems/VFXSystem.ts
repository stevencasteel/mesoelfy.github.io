import { IGameSystem, IParticleSystem, IGameEventService, IPanelSystem } from '@/engine/interfaces';
import { UnifiedEventService } from '@/engine/signals/UnifiedEventService';
import { GameEvents } from '@/engine/signals/GameEvents';
import { FastEventType, FX_LOOKUP, FXCode, FLOAT_SCALAR } from '@/engine/signals/FastEventBus';
import { ShakeSystem } from './ShakeSystem';
import { TimeSystem } from './TimeSystem';
import {
  ParticleSystem,
  PARTICLE_SHAPE_EMBER,
  PARTICLE_SHAPE_SHARD,
  PARTICLE_SHAPE_FLARE,
  RING_STYLE_FLASH,
  RING_STYLE_SHOCK,
  RING_STYLE_NOVA,
  RING_STYLE_CHROMA,
} from './ParticleSystem';
import { VFX_MANIFEST, VFXRecipe } from '@/engine/config/assets/VFXManifest';
import { ParticleShape } from '@/engine/ecs/types';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { PALETTE } from '@/engine/config/Palette';
import { GameStream } from '@/engine/state/GameStream';
import { hexToPacked, packedR, packedG, packedB } from '@/engine/graphics/ColorUtils';
import { WorldFX, IMPULSE_RIPPLE, IMPULSE_SLAM, IMPULSE_RESTORE } from '@/engine/graphics/WorldFX';
import { BOSS_SPAWN_POS } from '@/engine/config/Scenarios';

/** Body colour per enemy type for kill rings / combo shockwaves (cyan never used: reserved). */
const ENEMY_FX_COLOR: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const def of Object.values(ENEMIES)) {
    map[def.id] = def.visual.color;
  }
  return map;
})();

// Climax palettes (Round 4: molten = white-hot -> orange -> crimson, never gold)
const BOSS_MOLTEN = ['#FFFFFF', '#FFA36B', '#FF8A1F', '#FF5A1F', '#FF2B1F'];
// Armour debris: desaturated ash / ember tones, rendered as short spark LINES (never solid
// triangles that could be mistaken for hunters or bullets)
const BOSS_SHARDS = ['#C8A890', '#A88E7E', '#E0CFC0', '#B07A62'];
const RESTORE_GREEN = '#78F654';

/** Optional Core event (added in parallel by the Core builder); resolved by name so this compiles either way. */
const SECTOR_CLIMAX_EVENT = (GameEvents as unknown as Record<string, GameEvents | undefined>)['SECTOR_CLIMAX'];

// World-space radius of the in-world shockwave ring relative to the floor-ripple radius
const SHOCK_RING_SCALE = 0.42;

// Every kill dents the floor under it
const KILL_RIPPLE_RADIUS = 7;
const KILL_RIPPLE_STRENGTH = 0.8;
const KILL_RIPPLE_SECONDS = 1.1;

/**
 * Kill signatures. Every enemy type breaks into its own star, so a kill is recognisable from the
 * corner of the eye: rays = points of the star, reach = how far it throws, ring = elites only.
 */
interface KillSignature {
  rays: number;
  reach: number;
  ring: number;
}
const KILL_SIGNATURE: Record<string, KillSignature> = {
  [EnemyTypes.DRILLER]: { rays: 6, reach: 1.0, ring: 0 },
  [EnemyTypes.KAMIKAZE]: { rays: 12, reach: 1.25, ring: 0 },
  [EnemyTypes.HUNTER]: { rays: 4, reach: 1.7, ring: 0 },
  [EnemyTypes.MITOSIS]: { rays: 3, reach: 1.3, ring: 0 },
  [EnemyTypes.MITOSIS_SHARD]: { rays: 3, reach: 0.8, ring: 0 },
  [EnemyTypes.LEECH]: { rays: 8, reach: 1.6, ring: 5.5 },
  [EnemyTypes.SPLICER]: { rays: 2, reach: 2.6, ring: 5.0 },
  [EnemyTypes.AEGIS]: { rays: 6, reach: 1.6, ring: 6.0 },
  [EnemyTypes.BOSS_OVERLORD]: { rays: 16, reach: 3.0, ring: 0 },
};
const DEFAULT_SIGNATURE: KillSignature = { rays: 6, reach: 1.0, ring: 0 };
/** Every Nth link of a combo pays out with a wave through the floor. */
const COMBO_BEAT = 10;
/** Shockwaves smaller than this only move the floor; bigger ones also draw a ring in the arena. */
const MIN_DRAWN_SHOCK_RADIUS = 13;

export class VFXSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private isPotato = false;
  /** BOSS_SPAWNED fires inside the sim tick; the entrance beat waits for the boss pose (RenderSystem). */
  private pendingBossEntrance = 0;
  /** Phase 3 SYSTEM_MELTDOWN: sim-paced molten spark shedding + heat pulses through the arena. */
  private meltdownSparkAcc = 0;
  private meltdownPulseTimer = 0;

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

    // A shockwave moves the floor. Only the big ones also draw a ring in the arena.
    this.unsubs.push(this.events.subscribe(GameEvents.SHOCKWAVE, (p) => {
        const intensity = p.intensity ?? 1.0;
        const color = p.color || '#FFFFFF';
        const radius = Math.max(6, p.radius || 12);
        if (radius >= MIN_DRAWN_SHOCK_RADIUS) {
            this.rings?.spawnRing(
                p.x, p.y, color, Math.min(12, radius * SHOCK_RING_SCALE), 0.55, 0.035 + 0.015 * intensity, RING_STYLE_SHOCK
            );
        }
        WorldFX.pushImpulse(
            p.x, p.y, radius * 1.2, Math.min(1.9, 0.55 + intensity * 0.75),
            color, Math.min(1.9, 1.0 + radius * 0.03), IMPULSE_RIPPLE
        );
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ENEMY_DESTROYED, (p) => {
        const hex = ENEMY_FX_COLOR[p.type] ?? '#FFFFFF';
        const sig = KILL_SIGNATURE[p.type] ?? DEFAULT_SIGNATURE;
        this.killFlash(p.x, p.y, hex);
        this.starburst(p.x, p.y, hex, sig.rays, sig.reach);
        if (sig.ring > 0) this.rings?.spawnRing(p.x, p.y, hex, sig.ring, 0.5, 0.06, RING_STYLE_SHOCK);

        const combo = Math.floor(GameStream.get('COMBO'));
        const beat = combo >= COMBO_BEAT && combo % COMBO_BEAT === 0;
        WorldFX.pushImpulse(
            p.x, p.y,
            beat ? 18 : KILL_RIPPLE_RADIUS + sig.ring,
            beat ? 1.6 : KILL_RIPPLE_STRENGTH + sig.ring * 0.08,
            hex, beat ? 1.8 : KILL_RIPPLE_SECONDS, IMPULSE_RIPPLE
        );
    }));

    // --- CLIMAX BEATS ---
    this.unsubs.push(this.events.subscribe(GameEvents.BOSS_SPAWNED, () => {
        // Fired at the boss's real pose on the next render update (see update())
        this.pendingBossEntrance = 4;
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        if (p.phase >= 2) this.bossPhaseShatter(p.x, p.y, p.phase);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.BOSS_DEFEATED, (p) => {
        WorldFX.pushImpulse(p.x, p.y, 34, 2.0, '#FF8A1F', 3.0, IMPULSE_SLAM);
        const sys = this.rings;
        if (sys) {
            sys.spawnRing(p.x, p.y, '#FFFFFF', 6.5, 0.4, 0.16, RING_STYLE_FLASH);
            sys.spawnRing(p.x, p.y, '#FF8A1F', 20, 1.7, 0.05, RING_STYLE_NOVA);
            sys.spawnRing(p.x, p.y, '#FFA36B', 12, 1.2, 0.07, RING_STYLE_SHOCK, 0.15);
        }
        this.burst(p.x, p.y, BOSS_MOLTEN, 120, 18, 52, 0.5, 1.2, 1.0, 1.6, 1);
        this.burst(p.x, p.y, BOSS_SHARDS, 34, 12, 32, 0.45, 0.9, 1.0, 1.5, PARTICLE_SHAPE_SHARD);
        this.shakeSystem.addTrauma(0.9);
    }));

    if (SECTOR_CLIMAX_EVENT) {
        // Hull & panels restored for the boss stage: a green restore pulse sweeps the floor
        this.unsubs.push(this.events.subscribe(SECTOR_CLIMAX_EVENT, () => {
            WorldFX.pushImpulse(0, -6, 44, 1.3, RESTORE_GREEN, 2.4, IMPULSE_RESTORE);
            const sys = this.rings;
            if (sys) sys.spawnRing(0, -2, RESTORE_GREEN, 18, 1.3, 0.05, RING_STYLE_NOVA);
        }));
    }

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        const rect = this.panelSystem.getPanelRect(p.id);
        const x = rect?.x ?? p.x ?? 0;
        const y = rect?.y ?? 0;
        this.executeRecipe('REBOOT_HEAL', x, y);
        WorldFX.pushImpulse(x, y, 16, 1.1, PALETTE.PURPLE.PRIMARY, 1.6, IMPULSE_RIPPLE);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_DESTROYED, () => {
        this.shakeSystem.addTrauma(0.75);
        this.timeSystem.freeze(0.15);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_OVER, () => {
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
      WorldFX.advance(_delta);
      this.updateMeltdown(_delta);

      if (this.pendingBossEntrance > 0) {
          this.pendingBossEntrance--;
          if (WorldFX.bossActive) {
              this.pendingBossEntrance = 0;
              this.bossEntrance(WorldFX.bossX, WorldFX.bossY);
          } else if (this.pendingBossEntrance === 0) {
              this.bossEntrance(BOSS_SPAWN_POS.x, BOSS_SPAWN_POS.y);
          }
      }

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

  /**
   * SYSTEM_MELTDOWN (boss phase 3) must out-shout overdrive: the swollen core sheds molten spark
   * streaks off its hull and throbs a heat pulse through the arena (floor + dashboard distortion)
   * every ~0.75s. Paced on the sim delta, so a frozen capture still shows the latest sparks.
   */
  private updateMeltdown(delta: number) {
      if (!(delta > 0)) return;
      const active = WorldFX.bossActive === 1 && GameStream.get('BOSS_PHASE') >= 3 && GameStream.get('BOSS_HP') > 0;
      if (!active) {
          this.meltdownSparkAcc = 0;
          this.meltdownPulseTimer = 0;
          return;
      }
      const bx = WorldFX.bossX;
      const by = WorldFX.bossY;
      const hullR = WorldFX.bossRadius * 1.3;
      const interval = this.isPotato ? 0.12 : 0.045;
      this.meltdownSparkAcc += Math.min(delta, 0.25);
      while (this.meltdownSparkAcc >= interval) {
          this.meltdownSparkAcc -= interval;
          const a = Math.random() * Math.PI * 2;
          const sp = this.randomRange(5, 12);
          this.spawnHex(
              bx + Math.cos(a) * hullR, by + Math.sin(a) * hullR,
              BOSS_MOLTEN[1 + Math.floor(Math.random() * 3)],
              Math.cos(a) * sp, Math.sin(a) * sp,
              this.randomRange(0.3, 0.6), this.randomRange(0.8, 1.2), ParticleShape.SQUARE
          );
      }
      this.meltdownPulseTimer -= delta;
      if (this.meltdownPulseTimer <= 0) {
          this.meltdownPulseTimer = 0.75;
          WorldFX.pushImpulse(bx, by, WorldFX.bossRadius * 3.4, 0.75, '#FF5A1F', 1.1, IMPULSE_RIPPLE);
      }
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
      this.pendingBossEntrance = 0;
      this.meltdownSparkAcc = 0;
      this.meltdownPulseTimer = 0;
      WorldFX.reset();
  }

  /**
   * BOSS ENTRANCE: white materialization flash, crimson nova + molten shock rings, a radial
   * molten spark burst, slow armour shards, a deep floor crater and heavy shake. Must hit at
   * least as hard as overdrive.
   */
  private bossEntrance(x: number, y: number) {
      const sys = this.rings;
      if (sys) {
          sys.spawnRing(x, y, '#FFFFFF', 5.0, 0.4, 0.18, RING_STYLE_FLASH);
          sys.spawnRing(x, y, PALETTE.ENEMY.BOSS, 14, 1.2, 0.045, RING_STYLE_NOVA);
      }
      // Brief molten core bloom (short: the obsidian + crimson silhouette must read right away)
      for (let i = 0; i < 2; i++) this.spawnHex(x, y, i % 2 ? '#FFFFFF' : '#FF5A1F', 0, 0, 0.3, 6.0, 0);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 40 : 110, 20, 50, 0.45, 1.1, 0.9, 1.5, 1);
      this.burst(x, y, BOSS_SHARDS, this.isPotato ? 8 : 22, 10, 26, 0.35, 0.7, 0.9, 1.3, PARTICLE_SHAPE_SHARD);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 12 : 40, 2, 10, 1.0, 2.0, 0.5, 0.85, PARTICLE_SHAPE_EMBER);
      WorldFX.pushImpulse(x, y, 30, 2.0, PALETTE.ENEMY.BOSS, 2.8, IMPULSE_SLAM);
      this.shakeSystem.addTrauma(0.75);
  }

  /**
   * BOSS PHASE BREAK: armour shatters (long-lived drifting plates), white flash ring, molten
   * nova, floor slam. The boss logic adds its own SHOCKWAVE + trauma on top.
   */
  private bossPhaseShatter(x: number, y: number, phase: number) {
      const sys = this.rings;
      const hot = phase >= 3 ? PALETTE.ENEMY.BOSS : '#FF8A1F';
      if (sys) {
          sys.spawnRing(x, y, '#FFFFFF', 6.0, 0.36, 0.2, RING_STYLE_FLASH);
          // Chromatic flash ring: the phase break tears the image apart (RGB-split shock)
          const big = phase >= 3 ? 1.35 : 1.0;
          sys.spawnRing(x, y, '#FFFFFF', 17 * big, 0.9, 0.022, RING_STYLE_CHROMA, 0.14);
      }
      for (let i = 0; i < 3; i++) this.spawnHex(x, y, '#FFFFFF', 0, 0, 0.32, 6.5, 0);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 30 : 80, 16, 44, 0.4, 1.0, 0.9, 1.5, 1);
      // Shattered armour: a quick spray of ash spark lines (short-lived, never solid plates)
      this.burst(x, y, BOSS_SHARDS, this.isPotato ? 10 : 28, 12, 30, 0.4, 0.8, 0.9, 1.4, PARTICLE_SHAPE_SHARD);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 10 : 34, 2, 9, 1.2, 2.6, 0.5, 0.9, PARTICLE_SHAPE_EMBER);
      WorldFX.pushImpulse(x, y, 26, 1.8, hot, 2.6, IMPULSE_SLAM);
      this.shakeSystem.addTrauma(0.55);
  }

  /**
   * Kill flash: a brief bloom in the dying enemy's OWN hue (lightened), never a stack of pure-white
   * discs (Round 4 white-out fix). Two dots: a hot small core + a wider tinted halo.
   */
  private killFlash(x: number, y: number, bodyHex: string) {
      const p = hexToPacked(bodyHex);
      const r = packedR(p);
      const g = packedG(p);
      const b = packedB(p);
      const n = this.isPotato ? 1 : 2;
      for (let i = 0; i < n; i++) {
          const w = i === 0 ? 0.55 : 0.25;
          this.spawnRGB(
              x + (Math.random() - 0.5) * 0.3, y + (Math.random() - 0.5) * 0.3,
              r + (1 - r) * w, g + (1 - g) * w, b + (1 - b) * w,
              0, 0, this.randomRange(0.1, 0.16), i === 0 ? this.randomRange(1.6, 2.0) : this.randomRange(2.4, 3.0),
              ParticleShape.CIRCLE
          );
      }
  }

  /**
   * A star, not a cloud: rays leave the kill at even angles, each a file of sparks whose speeds are
   * spread so the ray stretches as it flies. White-hot at the tip, body colour at the root.
   */
  private starburst(x: number, y: number, hex: string, rays: number, reach: number) {
      const p = hexToPacked(hex);
      const r = packedR(p);
      const g = packedG(p);
      const b = packedB(p);
      const perRay = this.isPotato ? 2 : 5;
      const base = Math.random() * Math.PI * 2;
      for (let i = 0; i < rays; i++) {
          const a = base + (i / rays) * Math.PI * 2;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          for (let k = 0; k < perRay; k++) {
              const t = (k + 1) / perRay;
              const speed = 40 * reach * t;
              const w = 0.15 + 0.65 * t;
              this.spawnRGB(
                  x + cos * 0.2, y + sin * 0.2,
                  r + (1 - r) * w, g + (1 - g) * w, b + (1 - b) * w,
                  cos * speed, sin * speed,
                  0.3 + 0.16 * t, 1.5 - 0.5 * t, ParticleShape.SQUARE
              );
          }
      }
  }

  private burst(
      x: number, y: number, colors: string[], count: number,
      speedMin: number, speedMax: number, lifeMin: number, lifeMax: number,
      sizeMin: number, sizeMax: number, shape: number
  ) {
      for (let i = 0; i < count; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = this.randomRange(speedMin, speedMax);
          this.spawnHex(
              x, y, colors[i % colors.length],
              Math.cos(a) * sp, Math.sin(a) * sp,
              this.randomRange(lifeMin, lifeMax),
              this.randomRange(sizeMin, sizeMax),
              shape
          );
      }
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

      // Impacts are tinted by the struck SHOT: a hostile-bullet pink/red impact means a destructible
      // enemy orb (BOSS_ORB) was shot down - give it a crisp pop (shell shards + pop ring)
      if (r > 0.85 && g < 0.45 && b > 0.15 && b < 0.95) {
          this.executeRecipe('ORB_POP', x, y, impactAngle);
      }

      // HIT POP: a small hot flash dot on the struck hull plus a spray of hot spark lines that live
      // ~0.15-0.3s, so continuous fire leaves sparks visibly on the target in any still frame (the
      // hull itself flares in its OWN hue via RenderSystem). Round 4: the dot is small and tinted -
      // stacked white blooms used to white-out struck silhouettes.
      this.spawnRGB(
          x, y, 0.55 + 0.45 * r, 0.55 + 0.45 * g, 0.55 + 0.45 * b, 0, 0,
          this.randomRange(0.12, 0.18), this.randomRange(1.0, 1.3), ParticleShape.CIRCLE
      );

      const rawCount = this.randomRange(6, 9);
      const count = Math.max(3, Math.floor(rawCount * (this.isPotato ? 0.4 : 1.0)));

      for (let i = 0; i < count; i++) {
          const side = Math.random() > 0.5 ? 1 : -1;
          const deflection = 0.3 + (Math.random() * 1.2);
          const angle = impactAngle + (side * deflection);

          const speed = this.randomRange(9, 20);
          const vx = Math.cos(angle) * speed;
          const vy = Math.sin(angle) * speed;
          const life = this.randomRange(0.16, 0.3);

          // mostly white-hot, faintly tinted by the shot (never a full-saturation player bolt)
          const tint = 0.55 + Math.random() * 0.4;
          this.spawnRGB(
              x, y,
              r + (1 - r) * tint, g + (1 - g) * tint, b + (1 - b) * tint,
              vx, vy, life, 0.75 + Math.random() * 0.4,
              i % 3 === 2 ? PARTICLE_SHAPE_EMBER : ParticleShape.SQUARE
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

      // Muzzle flare: one star flare drifting along the recipe direction (DIRECTIONAL: angle + PI)
      const flare = recipe.flare;
      if (flare) {
          const dir = isDirectional ? angle + Math.PI : angle;
          this.spawnHex(x, y, flare.color, Math.cos(dir) * 1.5, Math.sin(dir) * 1.5, flare.life, flare.size, PARTICLE_SHAPE_FLARE);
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
