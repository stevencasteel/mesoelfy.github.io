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
import { PanelId } from '@/engine/config/PanelConfig';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { PALETTE } from '@/engine/config/Palette';
import { GameStream } from '@/engine/state/GameStream';
import { hexToPacked, packedR, packedG, packedB } from '@/engine/graphics/ColorUtils';
import { WorldFX, IMPULSE_RIPPLE, IMPULSE_SLAM, IMPULSE_RESTORE } from '@/engine/graphics/WorldFX';
import { BOSS_SPAWN_POS } from '@/engine/config/Scenarios';

// Colour grammar: every kill ring uses the archetype body hue (never pink / magenta / player cyan)
const KILL_SHOCKWAVE_CONFIG: Record<string, { color: string; radius: number; intensity: number }> = {
  [EnemyTypes.AEGIS]: { color: PALETTE.ENEMY.AEGIS, radius: 13.5, intensity: 1.3 },
  // (warm white: a saturated yellow ring would read as a yellow grid / overclock wave)
  [EnemyTypes.MITOSIS]: { color: '#FFF4DC', radius: 11.5, intensity: 1.15 },
  [EnemyTypes.SPLICER]: { color: PALETTE.ENEMY.SPLICER, radius: 13.0, intensity: 1.28 },
  [EnemyTypes.LEECH]: { color: PALETTE.ENEMY.LEECH, radius: 12.5, intensity: 1.25 },
  [EnemyTypes.BOSS_OVERLORD]: { color: PALETTE.ENEMY.BOSS, radius: 26.0, intensity: 1.5 },
};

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

// Every kill drives a ring through the floor grid AND the arena distortion layer, sized / timed so a
// still taken ~0.5s after a kill still shows it (Round 4: "the floor stayed flat in ordinary combat")
const KILL_RIPPLE_RADIUS = 9.5;
const KILL_RIPPLE_STRENGTH = 0.95;
const KILL_RIPPLE_SECONDS = 1.5;

const OVERCLOCK_GREEN_WHITE = PALETTE.OVERCLOCK.GREEN_WHITE;
const BOSS_EMBER = '#FF5A1F';

/**
 * COLOUR GRAMMAR for world reactions (Round 4): yellow / gold belongs to the mitosis body only.
 * A gold shockwave is an overclock / hijack-purge payoff (-> green-white) unless it erupts from the
 * boss (-> molten ember). Everything else keeps its own hue. Zero allocation (cached hex parse).
 */
const isGoldHue = (hex: string): boolean => {
    const p = hexToPacked(hex);
    const r = packedR(p);
    const g = packedG(p);
    const b = packedB(p);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 0.35 || (max - min) / max < 0.45) return false;
    // hue in ~[43, 68] degrees (gold / yellow): red and green both high, blue low
    return r >= g * 0.85 && g >= r * 0.72 && b < g * 0.62;
};

const grammarShockColor = (hex: string, x: number, y: number): string => {
    if (!isGoldHue(hex)) return hex;
    if (WorldFX.bossActive === 1) {
        const dx = x - WorldFX.bossX;
        const dy = y - WorldFX.bossY;
        const r = WorldFX.bossRadius * 2.2;
        if (dx * dx + dy * dy < r * r) return BOSS_EMBER;
    }
    return OVERCLOCK_GREEN_WHITE;
};

/** Floor / distortion tint: never a saturated yellow grid (mitosis kills ripple warm white). */
const gridSafeColor = (hex: string): string => (isGoldHue(hex) ? '#FFF4DC' : hex);

export class VFXSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private isPotato = false;
  private killCounter = 0;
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

    // In-world counterpart of the floor ripple: a crisp expanding shock ring
    this.unsubs.push(this.events.subscribe(GameEvents.SHOCKWAVE, (p) => {
        const sys = this.rings;
        if (!sys) return;
        const radius = Math.max(3.5, Math.min(14, (p.radius || 10) * SHOCK_RING_SCALE));
        const intensity = p.intensity ?? 1.0;
        const color = grammarShockColor(p.color || '#FFFFFF', p.x, p.y);
        sys.spawnRing(p.x, p.y, color, radius, 0.45 + radius * 0.025, 0.05 + 0.02 * intensity, RING_STYLE_SHOCK);
        // ...and the floor grid + arena distortion layer ripple outward from the same spot
        const floorRadius = Math.max(8, p.radius || 12);
        WorldFX.pushImpulse(
            p.x, p.y, floorRadius * 1.25, Math.min(2, 0.7 + intensity * 0.8),
            gridSafeColor(color), Math.min(2.2, 1.25 + floorRadius * 0.035), IMPULSE_RIPPLE
        );
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ENEMY_DESTROYED, (p) => {
        this.killCounter += 1;
        const bodyHex = ENEMY_FX_COLOR[p.type] ?? '#FFFFFF';
        this.killFlash(p.x, p.y, bodyHex);
        // Every kill drives a visible ring through the floor + distortion layer; elites / combos add
        // a full shockwave below
        WorldFX.pushImpulse(
            p.x, p.y, KILL_RIPPLE_RADIUS, KILL_RIPPLE_STRENGTH, gridSafeColor(bodyHex), KILL_RIPPLE_SECONDS, IMPULSE_RIPPLE
        );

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

  private getPanelX(panelId: PanelId): number {
      const rect = this.panelSystem.getPanelRect(panelId);
      return rect ? rect.x : 0;
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
      this.killCounter = 0;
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
          sys.spawnRing(x, y, '#FF8A1F', 9, 0.85, 0.06, RING_STYLE_SHOCK, 0.12);
          sys.spawnRing(x, y, '#FF5A1F', 6, 0.7, 0.08, RING_STYLE_FLASH, 0.24);
      }
      // Brief molten core bloom (short: the obsidian + crimson silhouette must read right away)
      for (let i = 0; i < 2; i++) this.spawnHex(x, y, i % 2 ? '#FFFFFF' : '#FF5A1F', 0, 0, 0.3, 6.0, 0);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 40 : 110, 20, 50, 0.45, 1.1, 0.9, 1.5, 1);
      this.burst(x, y, BOSS_SHARDS, this.isPotato ? 8 : 22, 10, 26, 0.35, 0.7, 0.9, 1.3, PARTICLE_SHAPE_SHARD);
      this.burst(x, y, BOSS_MOLTEN, this.isPotato ? 12 : 40, 2, 10, 1.0, 2.0, 0.5, 0.85, PARTICLE_SHAPE_EMBER);
      WorldFX.pushImpulse(x, y, 30, 2.0, PALETTE.ENEMY.BOSS, 2.8, IMPULSE_SLAM);
      this.events.emit(GameEvents.SHOCKWAVE, { x, y, radius: 28, color: '#FF8A1F', intensity: 1.6 });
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
          sys.spawnRing(x, y, '#FFFFFF', 11, 0.85, 0.04, RING_STYLE_NOVA);
          sys.spawnRing(x, y, hot, 8, 0.75, 0.07, RING_STYLE_FLASH, 0.1);
          // Chromatic flash ring: the phase break tears the image apart (RGB-split shock)
          const big = phase >= 3 ? 1.35 : 1.0;
          sys.spawnRing(x, y, '#FFFFFF', 10 * big, 0.6, 0.03, RING_STYLE_CHROMA);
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
