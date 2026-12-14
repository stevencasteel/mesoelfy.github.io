import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IAudioService } from '@/engine/interfaces';
import { AudioKey } from '@/engine/config/AssetKeys';
import { AudioServiceImpl } from './AudioService';

type ExtendedAudioService = IAudioService & {
  suspend?: () => Promise<void>;
  resume?: () => Promise<void>;
  ensureLabSounds?: () => Promise<void>;
  playSound(key: AudioKey, pan?: number, pitchRate?: number): void;
};

class AudioSystemFacade implements IAudioService {
  
  private get service(): ExtendedAudioService {
    try {
      return ServiceLocator.getAudioService() as ExtendedAudioService;
    } catch {
      const impl = new AudioServiceImpl();
      ServiceLocator.register('AudioService', impl);
      return impl;
    }
  }

  public async init() { return this.service.init(); }
  public async suspend() { return this.service.suspend?.(); }
  public async resume() { return this.service.resume?.(); }
  public async ensureLabSounds() { return this.service.ensureLabSounds?.(); }
  public startMusic() { this.service.startMusic(); }
  public nextTrack() { this.service.nextTrack(); }
  public stopAll() { this.service.stopAll(); }
  public updateVolumes() { this.service.updateVolumes(); }
  
  public playSound(key: AudioKey, pan?: number, pitchRate?: number) { this.service.playSound(key, pan, pitchRate); }
  public playAmbience(key: AudioKey) { this.service.playAmbience(key); }
  public duckMusic(intensity: number, duration: number) { this.service.duckMusic(intensity, duration); }
  public updateMasterFilter(integrity: number, timeConstant: number) { this.service.updateMasterFilter(integrity, timeConstant); }
  public getFrequencyData(array: Uint8Array) { this.service.getFrequencyData(array); }
  
  public playClick(pan?: number) { this.service.playClick(pan); }
  public playHover(pan?: number) { this.service.playHover(pan); }
  public playBootSequence() { this.service.playBootSequence(); }
  public playDrillSound() { this.service.playDrillSound(); }
  public playRebootZap() { this.service.playRebootZap(); }
}

export const AudioSystem = new AudioSystemFacade();
