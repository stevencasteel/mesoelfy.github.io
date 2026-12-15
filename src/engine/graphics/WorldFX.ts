import { hexToPacked, packedR, packedG, packedB } from './ColorUtils';

/**
 * WORLD REACTION BUS (zero allocation).
 *
 * Shared between the engine's render-phase systems (VFXSystem pushes impulses and advances
 * the clock, RenderSystem publishes the boss pose) and the background WireframeFloor canvas,
 * which deforms its grid from this data: ripple rings from explosions / shockwaves, a gravity
 * well under the boss, kinks along firing beams (read from TelegraphBuffer).
 *
 * Impulse ages run on the engine's render delta, so floor ripples stay in lock-step with the
 * particles and rings they accompany (pause / fixed-step stepping freezes them together).
 */
export const MAX_FLOOR_IMPULSES = 10;

/** Impulse kinds (floor shader styling). */
export const IMPULSE_RIPPLE = 0; // expanding ring wave (explosions, shockwaves)
export const IMPULSE_SLAM = 1; // deep crater + big slow ring (boss materialize / phase break)
export const IMPULSE_RESTORE = 2; // wide soft green restore pulse (sector climax)

class WorldFXService {
  /** Seconds of engine render time (advanced by VFXSystem.update). */
  public simTime = 0;

  public readonly impX = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impY = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impStart = new Float32Array(MAX_FLOOR_IMPULSES).fill(-1000);
  public readonly impDuration = new Float32Array(MAX_FLOOR_IMPULSES).fill(1);
  public readonly impRadius = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impStrength = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impKind = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impR = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impG = new Float32Array(MAX_FLOOR_IMPULSES);
  public readonly impB = new Float32Array(MAX_FLOOR_IMPULSES);
  private cursor = 0;

  /** Boss pose (game world units), refreshed every render frame by RenderSystem. */
  public bossActive = 0;
  public bossX = 0;
  public bossY = 0;
  public bossRadius = 3;
  private bossSeenFrame = 0;
  private frame = 0;

  /**
   * Player ship pose (game world units), published every render frame by the PlayerActor.
   * Additive blooms / flares / flash rings read it to cap their glow near the ship
   * (nothing may cover the player identity).
   */
  public playerActive = 0;
  public playerX = 0;
  public playerY = 0;

  /**
   * Live hostile entity count (enemies + hostile projectiles) from the last render sweep.
   * The floor grid / distortion layer dim + desaturate as the arena fills, so entities stay on top.
   */
  public hostileCount = 0;

  public advance(dt: number) {
    if (dt > 0 && Number.isFinite(dt)) this.simTime += Math.min(dt, 0.25);
  }

  /**
   * @param x,y      game world position of the event
   * @param radius   final ring radius in game world units
   * @param strength 0.3 .. 2 (displacement / glow energy)
   * @param duration seconds
   */
  public pushImpulse(
    x: number,
    y: number,
    radius: number,
    strength: number,
    colorHex: string,
    duration: number,
    kind: number = IMPULSE_RIPPLE
  ) {
    // Prefer recycling the slot with the least remaining life so big events survive bursts of kills
    let idx = this.cursor;
    let bestLeft = Infinity;
    for (let i = 0; i < MAX_FLOOR_IMPULSES; i++) {
      const left = this.impStart[i] + this.impDuration[i] - this.simTime;
      if (left <= 0) {
        idx = i;
        bestLeft = -1;
        break;
      }
      // weight by strength so a boss slam is not evicted by a small kill ripple
      const score = left * (0.5 + this.impStrength[i]);
      if (score < bestLeft) {
        bestLeft = score;
        idx = i;
      }
    }
    this.cursor = (idx + 1) % MAX_FLOOR_IMPULSES;

    const p = hexToPacked(colorHex);
    this.impX[idx] = x;
    this.impY[idx] = y;
    this.impStart[idx] = this.simTime;
    this.impDuration[idx] = Math.max(0.1, duration);
    this.impRadius[idx] = Math.max(1, radius);
    this.impStrength[idx] = strength;
    this.impKind[idx] = kind;
    this.impR[idx] = packedR(p);
    this.impG[idx] = packedG(p);
    this.impB[idx] = packedB(p);
  }

  /** Call once per render frame before publishing the boss (RenderSystem). */
  public beginFrame() {
    this.frame++;
  }

  public setBoss(x: number, y: number, radius: number) {
    this.bossActive = 1;
    this.bossX = x;
    this.bossY = y;
    this.bossRadius = radius;
    this.bossSeenFrame = this.frame;
  }

  /** Call once per render frame after the entity sweep: drops the boss if it was not seen. */
  public endFrame() {
    if (this.bossSeenFrame !== this.frame) this.bossActive = 0;
  }

  public setPlayer(x: number, y: number, active: boolean) {
    this.playerX = x;
    this.playerY = y;
    this.playerActive = active ? 1 : 0;
  }

  public reset() {
    this.impStart.fill(-1000);
    this.bossActive = 0;
    this.cursor = 0;
    this.hostileCount = 0;
  }
}

export const WorldFX = new WorldFXService();
