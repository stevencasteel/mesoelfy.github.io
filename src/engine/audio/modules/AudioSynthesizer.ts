import { SoundDef } from '@/engine/config/assets/AudioManifest';
import { SYS_LIMITS } from '@/engine/config/constants/SystemConstants';

type SynthWindow = Window & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
  OfflineAudioContext?: typeof OfflineAudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
};

export class AudioSynthesizer {
  public static async generate(recipe: SoundDef): Promise<AudioBuffer | null> {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as SynthWindow;
    const AudioContextClass = win.AudioContext || win.webkitAudioContext;
    const OfflineContextClass = win.OfflineAudioContext || win.webkitOfflineAudioContext;
    if (!AudioContextClass || !OfflineContextClass) return null;

    const sampleRate = SYS_LIMITS.SAMPLE_RATE;
    const length = Math.ceil(sampleRate * recipe.duration);
    if (length <= 0) return null;

    const isSeamlessLoop = Boolean(recipe.loop);
    const fadeSamples = isSeamlessLoop ? Math.min(Math.floor(sampleRate * 0.1), Math.floor(length / 4)) : 0;
    const renderLength = isSeamlessLoop ? length + fadeSamples * 2 : length;
    const renderDuration = renderLength / sampleRate;

    const offline = new OfflineContextClass(1, renderLength, sampleRate);
    const mainGain = offline.createGain();
    mainGain.connect(offline.destination);

    if (isSeamlessLoop) {
      mainGain.gain.setValueAtTime(recipe.volume, 0);
    } else {
      const attack = recipe.attack || 0.005;
      mainGain.gain.setValueAtTime(0, 0);
      mainGain.gain.linearRampToValueAtTime(recipe.volume, attack);
      if (recipe.duration < 10.0) mainGain.gain.exponentialRampToValueAtTime(0.01, recipe.duration);
      else mainGain.gain.setValueAtTime(recipe.volume, recipe.duration);
    }

    let outputNode: AudioNode = mainGain;
    if (recipe.distortion) {
        const shaper = offline.createWaveShaper();
        shaper.curve = this.makeDistortionCurve(recipe.distortion);
        shaper.connect(outputNode);
        outputNode = shaper;
    }
    if (recipe.tremolo) {
        const tremoloNode = offline.createGain();
        tremoloNode.connect(outputNode);
        outputNode = tremoloNode;
        const lfo = offline.createOscillator();
        lfo.type = recipe.tremolo.wave || 'sine';
        lfo.frequency.value = recipe.tremolo.rate;
        const lfoGain = offline.createGain();
        lfoGain.gain.value = recipe.tremolo.depth;
        tremoloNode.gain.value = 1.0 - (recipe.tremolo.depth / 2);
        lfo.connect(lfoGain);
        lfoGain.connect(tremoloNode.gain);
        lfo.start();
    }
    if (recipe.type === 'oscillator') {
        const osc = offline.createOscillator();
        osc.type = recipe.wave || 'sine';
        osc.frequency.setValueAtTime(recipe.frequency[0], 0);
        if (recipe.frequency[1] !== recipe.frequency[0]) {
            osc.frequency.exponentialRampToValueAtTime(recipe.frequency[1], renderDuration);
        }
        if (recipe.fm) {
           const modOsc = offline.createOscillator();
           const modGain = offline.createGain();
           modOsc.type = recipe.fm.modType;
           modOsc.frequency.value = recipe.fm.modFreq;
           modGain.gain.value = recipe.fm.modIndex;
           modOsc.connect(modGain);
           modGain.connect(osc.frequency);
           modOsc.start();
        }
        osc.connect(outputNode);
        osc.start();
    } else if (recipe.type === 'noise') {
        const noiseBuffer = offline.createBuffer(1, renderLength, sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < renderLength; i++) data[i] = Math.random() * 2 - 1;
        const noise = offline.createBufferSource();
        noise.buffer = noiseBuffer;
        if (recipe.filter) {
            const filter = offline.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(recipe.filter[0], 0);
            if (recipe.filter[1] !== recipe.filter[0]) {
                filter.frequency.exponentialRampToValueAtTime(recipe.filter[1], renderDuration);
            }
            noise.connect(filter);
            filter.connect(outputNode);
        } else noise.connect(outputNode);
        noise.start();
    }

    const rendered = await offline.startRendering();
    if (!isSeamlessLoop || fadeSamples <= 0) {
        return rendered;
    }

    // Equal-power crossfade tail into head past filter warmup for a click-free seamless loop
    const loopBuffer = offline.createBuffer(1, length, sampleRate);
    const src = rendered.getChannelData(0);
    const dst = loopBuffer.getChannelData(0);
    const halfPi = Math.PI * 0.5;
    for (let i = 0; i < fadeSamples; i++) {
        const t = i / fadeSamples;
        dst[i] =
            src[fadeSamples + length + i] * Math.cos(t * halfPi) +
            src[fadeSamples + i] * Math.sin(t * halfPi);
    }
    for (let i = fadeSamples; i < length; i++) {
        dst[i] = src[fadeSamples + i];
    }
    return loopBuffer;
  }

  private static makeDistortionCurve(amount: number) {
    const n_samples = SYS_LIMITS.SAMPLE_RATE;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }
}
