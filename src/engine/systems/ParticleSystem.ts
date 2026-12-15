import { IParticleSystem } from '@/engine/interfaces';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';
import { PhysicsConfig } from '@/engine/config/PhysicsConfig';
import { ParticleShape } from '@/engine/ecs/types';
import { hexToPacked, packedR, packedG, packedB } from '@/engine/graphics/ColorUtils';

const MAX_PARTICLES = SYS_LIMITS.MAX_PARTICLES;
export const MAX_FLASH_RINGS = 96;

/** Extra particle shapes (stored as floats next to ParticleShape.CIRCLE / SQUARE). */
export const PARTICLE_SHAPE_SHARD = 2; // debris spark line (thin desaturated streak, never a solid triangle)
export const PARTICLE_SHAPE_EMBER = 3; // small round flickering cooling spark dot
export const PARTICLE_SHAPE_FLARE = 4; // 4-point star flare (muzzle flash), aligned with its velocity

/** Flash ring render styles (see ParticleActor RING_FRAG). */
export const RING_STYLE_FLASH = 0; // thin fast ring + brief filled flash disc
export const RING_STYLE_SHOCK = 1; // thick shockwave with bright leading edge
export const RING_STYLE_NOVA = 2; // huge double ring + strong radial flash (overdrive / death)
export const RING_STYLE_CHROMA = 3; // chromatic-aberration split ring (boss phase change)

export class ParticleSystem implements IParticleSystem {
  public count = 0;

  public x = new Float32Array(MAX_PARTICLES);
  public y = new Float32Array(MAX_PARTICLES);
  public vx = new Float32Array(MAX_PARTICLES);
  public vy = new Float32Array(MAX_PARTICLES);
  public life = new Float32Array(MAX_PARTICLES);
  public maxLife = new Float32Array(MAX_PARTICLES);
  public size = new Float32Array(MAX_PARTICLES);
  public shape = new Float32Array(MAX_PARTICLES);

  public r = new Float32Array(MAX_PARTICLES);
  public g = new Float32Array(MAX_PARTICLES);
  public b = new Float32Array(MAX_PARTICLES);

  // --- Pooled expanding flash / shockwave rings (zero allocation) ---
  public ringCount = 0;
  public ringX = new Float32Array(MAX_FLASH_RINGS);
  public ringY = new Float32Array(MAX_FLASH_RINGS);
  public ringLife = new Float32Array(MAX_FLASH_RINGS);
  public ringMaxLife = new Float32Array(MAX_FLASH_RINGS);
  public ringDelay = new Float32Array(MAX_FLASH_RINGS);
  public ringRadius = new Float32Array(MAX_FLASH_RINGS);
  public ringThickness = new Float32Array(MAX_FLASH_RINGS);
  public ringStyle = new Float32Array(MAX_FLASH_RINGS);
  public ringR = new Float32Array(MAX_FLASH_RINGS);
  public ringG = new Float32Array(MAX_FLASH_RINGS);
  public ringB = new Float32Array(MAX_FLASH_RINGS);

  constructor() {
    this.count = 0;
  }

  update(delta: number, _time: number): void {
    this.updateRings(delta);
    if (this.count === 0) return;

    const baseFriction = PhysicsConfig.PARTICLES.FRICTION;
    const timeRatio = delta * 60;
    const friction = Math.pow(baseFriction, timeRatio);

    let i = 0;
    while (i < this.count) {
      this.life[i] -= delta;

      if (this.life[i] <= 0) {
        this.swap(i, this.count - 1);
        this.count--;
        continue;
      }

      this.x[i] += this.vx[i] * delta;
      this.y[i] += this.vy[i] * delta;

      this.vx[i] *= friction;
      this.vy[i] *= friction;

      i++;
    }
  }

  private updateRings(delta: number) {
    let i = 0;
    while (i < this.ringCount) {
      if (this.ringDelay[i] > 0) {
        this.ringDelay[i] -= delta;
        i++;
        continue;
      }
      this.ringLife[i] -= delta;
      if (this.ringLife[i] <= 0) {
        this.swapRing(i, this.ringCount - 1);
        this.ringCount--;
        continue;
      }
      i++;
    }
  }

  public spawn(
      x: number, y: number,
      colorHex: string,
      vx: number, vy: number,
      life: number,
      size: number = 1.0,
      shape: ParticleShape | number = ParticleShape.CIRCLE
  ) {
    const p = hexToPacked(colorHex);
    this.spawnRGB(x, y, packedR(p), packedG(p), packedB(p), vx, vy, life, size, shape);
  }

  /** Spawn with display-space rgb (0..1+) — no string parsing. */
  public spawnRGB(
      x: number, y: number,
      r: number, g: number, b: number,
      vx: number, vy: number,
      life: number,
      size: number = 1.0,
      shape: number = ParticleShape.CIRCLE
  ) {
    if (this.count >= MAX_PARTICLES || life <= 0) return;

    const idx = this.count;
    this.x[idx] = x;
    this.y[idx] = y;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.life[idx] = life;
    this.maxLife[idx] = life;
    this.size[idx] = size;
    this.shape[idx] = shape;
    this.r[idx] = r;
    this.g[idx] = g;
    this.b[idx] = b;

    this.count++;
  }

  /**
   * Expanding in-world flash ring.
   * @param radius   final radius in world units
   * @param life     seconds to expand & fade
   * @param thickness ring band thickness as a fraction of the radius
   * @param style    RING_STYLE_*
   * @param delay    seconds before the ring starts (staggered echoes)
   */
  public spawnRing(
      x: number, y: number,
      colorHex: string,
      radius: number,
      life: number,
      thickness: number = 0.08,
      style: number = RING_STYLE_FLASH,
      delay: number = 0
  ) {
    if (life <= 0 || radius <= 0) return;
    let idx = this.ringCount;
    if (idx >= MAX_FLASH_RINGS) {
      // Recycle the oldest-progressed ring so big events are never dropped
      let best = 0;
      let bestLeft = Infinity;
      for (let i = 0; i < this.ringCount; i++) {
        const left = this.ringLife[i] / Math.max(0.0001, this.ringMaxLife[i]);
        if (left < bestLeft) {
          bestLeft = left;
          best = i;
        }
      }
      idx = best;
    } else {
      this.ringCount++;
    }
    const p = hexToPacked(colorHex);
    this.ringX[idx] = x;
    this.ringY[idx] = y;
    this.ringLife[idx] = life;
    this.ringMaxLife[idx] = life;
    this.ringDelay[idx] = Math.max(0, delay);
    this.ringRadius[idx] = radius;
    this.ringThickness[idx] = thickness;
    this.ringStyle[idx] = style;
    this.ringR[idx] = packedR(p);
    this.ringG[idx] = packedG(p);
    this.ringB[idx] = packedB(p);
  }

  private swap(a: number, b: number) {
    if (a === b) return;

    this.x[a] = this.x[b];
    this.y[a] = this.y[b];
    this.vx[a] = this.vx[b];
    this.vy[a] = this.vy[b];
    this.life[a] = this.life[b];
    this.maxLife[a] = this.maxLife[b];
    this.size[a] = this.size[b];
    this.shape[a] = this.shape[b];
    this.r[a] = this.r[b];
    this.g[a] = this.g[b];
    this.b[a] = this.b[b];
  }

  private swapRing(a: number, b: number) {
    if (a === b) return;
    this.ringX[a] = this.ringX[b];
    this.ringY[a] = this.ringY[b];
    this.ringLife[a] = this.ringLife[b];
    this.ringMaxLife[a] = this.ringMaxLife[b];
    this.ringDelay[a] = this.ringDelay[b];
    this.ringRadius[a] = this.ringRadius[b];
    this.ringThickness[a] = this.ringThickness[b];
    this.ringStyle[a] = this.ringStyle[b];
    this.ringR[a] = this.ringR[b];
    this.ringG[a] = this.ringG[b];
    this.ringB[a] = this.ringB[b];
  }

  public getCount() { return this.count; }

  public getData() {
    return {
        x: this.x,
        y: this.y,
        life: this.life,
        maxLife: this.maxLife,
        r: this.r,
        g: this.g,
        b: this.b
    };
  }

  teardown(): void {
    this.count = 0;
    this.ringCount = 0;
  }
}
