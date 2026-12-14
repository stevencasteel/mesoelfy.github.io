import { useStore } from '@/engine/state/global/useStore';
import { AUDIO_MANIFEST, CORE_AUDIO_KEYS, LAB_AUDIO_KEYS } from '@/engine/config/assets/AudioManifest';
import { IAudioService } from '@/engine/interfaces';
import { AudioContextManager } from './modules/AudioContextManager';
import { AudioSynthesizer } from './modules/AudioSynthesizer';
import { AudioMixer } from './modules/AudioMixer';
import { SoundBank } from './modules/SoundBank';
import { VoiceManager } from './modules/VoiceManager';
import { AudioKey } from '@/engine/config/AssetKeys';

const CRITICAL_SOUNDS: AudioKey[] = ['ui_click', 'ui_hover', 'ui_menu_open', 'ui_menu_close', 'fx_boot_sequence', 'ambience_core'];

export class AudioServiceImpl implements IAudioService {
  private ctxManager = new AudioContextManager();
  private mixer = new AudioMixer(this.ctxManager);
  private bank = new SoundBank();
  private voices = new VoiceManager(this.ctxManager, this.bank, this.mixer);
  
  public isReady = false;
  private initPromise: Promise<void> | null = null;
  private labSoundsPromise: Promise<void> | null = null;
  private interactionListenersAttached = false;
  private hasInteracted = false; 
  private _autoStartAmbience = false; 
  private genQueue: AudioKey[] = [];
  private isGenerating = false;
  private generatingPromises = new Map<AudioKey, Promise<void>>();
  private pendingSounds: { key: AudioKey, pan: number, pitchRate: number }[] = [];

  public init(): Promise<void> {
    if (this.isReady) {
      this.ctxManager.resume();
      return Promise.resolve();
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.performInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  private async performInit(): Promise<void> {
    const ctx = this.ctxManager.init();
    if (!ctx) {
      this.initPromise = null;
      return;
    }
    this.mixer.init();
    this.updateVolumes();
    
    await this.generateList(CRITICAL_SOUNDS);
    // Only pre-generate core sounds at boot; LAB_RESOURCES are deferred until requested
    this.genQueue = (CORE_AUDIO_KEYS as AudioKey[]).filter(k => !this.bank.has(k));
    this.processQueue();
    this.setupGlobalInteraction();
    this.isReady = true;
    if (this.pendingSounds.length > 0) {
        this.pendingSounds.forEach(s => this.playSound(s.key, s.pan, s.pitchRate));
        this.pendingSounds = [];
    }
    if (this._autoStartAmbience) this.playAmbience('ambience_core');
  }

  public ensureLabSounds(): Promise<void> {
    if (this.labSoundsPromise) return this.labSoundsPromise;
    const missing = (LAB_AUDIO_KEYS as AudioKey[]).filter(k => !this.bank.has(k));
    if (missing.length === 0) return Promise.resolve();

    this.labSoundsPromise = this.generateList(missing).catch((err) => {
      this.labSoundsPromise = null;
      throw err;
    });
    return this.labSoundsPromise;
  }

  private async generateList(keys: AudioKey[]) {
      await Promise.all(keys.map(key => this.generateSingle(key)));
  }

  private generateSingle(key: AudioKey): Promise<void> {
      if (this.bank.has(key)) return Promise.resolve();
      const existing = this.generatingPromises.get(key);
      if (existing) return existing;

      const recipe = AUDIO_MANIFEST[key];
      if (!recipe) return Promise.resolve();

      const promise = AudioSynthesizer.generate(recipe)
        .then((buffer) => {
          if (buffer) this.bank.add(key, buffer);
        })
        .finally(() => {
          this.generatingPromises.delete(key);
        });
      this.generatingPromises.set(key, promise);
      return promise;
  }

  private processQueue() {
      if (this.genQueue.length === 0 || this.isGenerating) return;
      this.isGenerating = true;
      const nextKey = this.genQueue.shift();
      if (nextKey) {
          this.generateSingle(nextKey).then(() => {
              this.isGenerating = false;
              setTimeout(() => this.processQueue(), 10);
          });
      } else this.isGenerating = false;
  }

  private setupGlobalInteraction() {
      if (this.interactionListenersAttached || typeof window === 'undefined') return;
      this.interactionListenersAttached = true;

      const wakeUp = () => {
          if (this.hasInteracted) return;
          this.hasInteracted = true; 
          this.ctxManager.resume();
          if (this.isReady) this.playAmbience('ambience_core');
          window.removeEventListener('pointerdown', wakeUp);
          window.removeEventListener('keydown', wakeUp);
      };
      window.addEventListener('pointerdown', wakeUp);
      window.addEventListener('keydown', wakeUp);
  }

  public async suspend(): Promise<void> {
      this.voices.pauseMusic();
      await this.ctxManager.suspend();
  }

  public async resume(): Promise<void> {
      await this.ctxManager.resume();
      this.voices.resumeMusic();
  }

  public updateVolumes() {
      this.mixer.updateVolumes(useStore.getState().audioSettings);
  }

  public playSound(key: AudioKey, pan: number = 0, pitchRate: number = 1.0) {
      if (!this.isReady) {
          if (CRITICAL_SOUNDS.includes(key)) {
              this.pendingSounds.push({ key, pan, pitchRate });
          }
          return;
      }

      if (this.bank.has(key)) {
          this.voices.playSFX(key, pan, pitchRate);
      } else if (AUDIO_MANIFEST[key]) {
          this.generateSingle(key).then(() => {
              if (this.bank.has(key)) {
                  this.voices.playSFX(key, pan, pitchRate);
              }
          });
      }
  }

  public playAmbience(key: AudioKey) {
    if (!this.isReady) return;
    if (this.bank.has(key)) this.voices.playAmbience(key);
    else this.generateSingle(key).then(() => this.voices.playAmbience(key));
  }

  public startMusic() {
    this.ctxManager.resume();
    this.voices.startMusic();
    if (this.isReady && this.bank.has('ambience_core')) this.playAmbience('ambience_core');
    else this._autoStartAmbience = true;
  }

  public nextTrack() { this.voices.nextTrack(); }
  public duckMusic(intensity: number, duration: number) { this.mixer.duckMusic(intensity, duration); }
  public updateMasterFilter(integrity: number, timeConstant: number) { this.mixer.updateMasterFilter(integrity, timeConstant); }
  public getFrequencyData(array: Uint8Array) { this.mixer.getByteFrequencyData(array); }
  
  public stopAll() {
      this.voices.stopAll();
      this._autoStartAmbience = false;
      this.pendingSounds = [];
  }

  public playClick(pan: number = 0) { this.playSound('ui_click', pan); }
  public playHover(pan: number = 0) { this.playSound('ui_hover', pan); }
  public playBootSequence() { this.playSound('fx_boot_sequence'); } 
  public playDrillSound() { this.playSound('loop_drill'); }
  public playRebootZap() { this.playSound('loop_reboot'); }
}
