type AudioWindow = Window & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

export class AudioContextManager {
  private _ctx: AudioContext | null = null;

  public get ctx(): AudioContext | null {
    return this._ctx;
  }

  public init(): AudioContext | null {
    if (this._ctx && this._ctx.state !== 'closed') return this._ctx;

    if (typeof window === 'undefined') return null;

    const win = window as unknown as AudioWindow;
    const AudioContextClass = win.AudioContext || win.webkitAudioContext;
    if (!AudioContextClass) return null;

    this._ctx = new AudioContextClass();
    return this._ctx;
  }

  public async suspend(): Promise<void> {
    if (!this._ctx || this._ctx.state === 'closed') return;
    if (this._ctx.state === 'running') {
      try {
        await this._ctx.suspend();
      } catch (e) {
        console.warn('[AudioContext] Suspend failed:', e);
      }
    }
  }

  public async resume(): Promise<void> {
    if (!this._ctx || this._ctx.state === 'closed') return;
    if (this._ctx.state === 'suspended') {
      try {
        await this._ctx.resume();
      } catch (e) {
        console.warn('[AudioContext] Resume failed:', e);
      }
    }
  }

  public get currentTime(): number {
    return this._ctx ? this._ctx.currentTime : 0;
  }
}
