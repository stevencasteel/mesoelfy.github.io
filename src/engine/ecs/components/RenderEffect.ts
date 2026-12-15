import { Component } from '@/engine/ecs/Component';
import { ComponentType } from '@/engine/ecs/ComponentType';

export class RenderEffect extends Component {
  readonly _type = ComponentType.RenderEffect;

  constructor(
    public flash: number = 0,
    public shudder: number = 0,
    public spawnProgress: number = 0.0, 
    public spawnVelocity: number = 0.0, 
    public elasticity: number = 0.1,
    public pulseSpeed: number = 0,
    // Legacy flash target. Round 4: RenderSystem flashes every body over-bright in ITS OWN hue
    // (hue-tinted, never a pure-white silhouette), so these are no longer read.
    public flashR: number = 3.2,
    public flashG: number = 3.2,
    public flashB: number = 3.2,
    public squashFactor: number = 0.0 // NEW: 0.0 (Normal) -> 1.0 (Fully Squashed)
  ) {
    super();
  }

  public reset(data: Partial<RenderEffect>) {
    this.flash = 0;
    this.shudder = 0;
    this.spawnProgress = data.spawnProgress ?? 0.0; 
    this.spawnVelocity = 0.0;
    this.elasticity = data.elasticity ?? 0.1;
    this.pulseSpeed = data.pulseSpeed ?? 0;
    this.flashR = data.flashR ?? 3.2;
    this.flashG = data.flashG ?? 3.2;
    this.flashB = data.flashB ?? 3.2;
    this.squashFactor = 0.0;
    return this;
  }
}
