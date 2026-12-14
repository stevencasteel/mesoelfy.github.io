export class AudioChannel {
  public readonly panner: StereoPannerNode;
  public readonly gain: GainNode;
  
  private _isBusy: boolean = false;
  private currentSource: AudioBufferSourceNode | null = null;
  private onRelease: (channel: AudioChannel) => void;

  constructor(ctx: AudioContext, destination: AudioNode, onRelease: (c: AudioChannel) => void) {
    this.onRelease = onRelease;
    
    // Create persistent graph nodes
    this.panner = ctx.createStereoPanner();
    this.gain = ctx.createGain();

    // Wire them up: Panner -> Gain -> Destination (Mixer Bus)
    this.panner.connect(this.gain);
    this.gain.connect(destination);
  }

  public get isBusy() { return this._isBusy; }

  public play(
    ctx: AudioContext, 
    buffer: AudioBuffer, 
    volume: number, 
    pan: number, 
    pitchVariance: number,
    pitchRate: number = 1.0
  ) {
    this._isBusy = true;
    
    // Cancel any previous automation to prevent glitches on rapid reuse
    const now = ctx.currentTime;
    this.panner.pan.cancelScheduledValues(now);
    this.panner.pan.setValueAtTime(pan, now);
    
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(volume, now);

    // Ephemeral Source (Web Audio API requires a new source node per playback)
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = Math.max(0.25, Math.min(4.0, pitchRate));

    if (pitchVariance > 0) {
        source.detune.value = (Math.random() * pitchVariance * 2) - pitchVariance;
    }

    // Connect to our persistent channel stack
    source.connect(this.panner);

    // Cleanup Logic
    source.onended = () => {
        source.onended = null;
        try {
            source.disconnect();
        } catch {
            // Ignore if already disconnected
        }
        if (this.currentSource === source) {
            this.currentSource = null;
        }
        if (this._isBusy) {
            this._isBusy = false;
            this.onRelease(this);
        }
    };

    this.currentSource = source;
    source.start(now);
  }

  public stop() {
    const wasBusy = this._isBusy;
    if (this.currentSource) {
        this.currentSource.onended = null;
        try {
            this.currentSource.stop();
            this.currentSource.disconnect();
        } catch {
            // Ignore if already stopped
        }
        this.currentSource = null;
    }
    this._isBusy = false;
    if (wasBusy) {
        this.onRelease(this);
    }
  }
}
