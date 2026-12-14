/**
 * Zero-allocation frame-cleared telegraph buffer shared between ECS systems
 * (Splicer beams, Aegis shield tethers, Boss dash lanes, Wave spawn rings)
 * and the R3F TelegraphActor renderer.
 */

export interface BeamTelegraph {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  color: string;
  opacity: number;
  phase: 'locking' | 'locked' | 'firing';
}

export interface TetherTelegraph {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  opacity: number;
}

export interface RingTelegraph {
  x: number;
  y: number;
  radius: number;
  progress: number; // 0..1
  color: string;
  opacity: number;
}

export interface LaneTelegraph {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  color: string;
  opacity: number;
}

class TelegraphBufferService {
  public readonly beams: BeamTelegraph[] = [];
  public readonly tethers: TetherTelegraph[] = [];
  public readonly rings: RingTelegraph[] = [];
  public readonly lanes: LaneTelegraph[] = [];

  public clearFrame() {
    this.beams.length = 0;
    this.tethers.length = 0;
    this.lanes.length = 0;
  }

  public clearRings() {
    this.rings.length = 0;
  }

  public clearAll() {
    this.beams.length = 0;
    this.tethers.length = 0;
    this.rings.length = 0;
    this.lanes.length = 0;
  }

  public pushBeam(beam: BeamTelegraph) {
    if (this.beams.length < 32) this.beams.push(beam);
  }

  public pushTether(tether: TetherTelegraph) {
    if (this.tethers.length < 48) this.tethers.push(tether);
  }

  public pushRing(ring: RingTelegraph) {
    if (this.rings.length < 64) this.rings.push(ring);
  }

  public pushLane(lane: LaneTelegraph) {
    if (this.lanes.length < 16) this.lanes.push(lane);
  }
}

export const TelegraphBuffer = new TelegraphBufferService();
