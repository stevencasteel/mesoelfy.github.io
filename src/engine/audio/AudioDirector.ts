import { IGameSystem, IPanelSystem, IGameEventService, IAudioService } from '@/engine/interfaces';
import { FastEventType, SOUND_LOOKUP, SoundCode, FLOAT_SCALAR } from '@/engine/signals/FastEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { AudioKey } from '@/engine/config/AssetKeys';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameStream } from '@/engine/state/GameStream';

// Pentatonic major scale ratios (C, D, E, G, A across 2+ octaves) for 1x-16x combo chimes
const PENTATONIC_RATIOS = [
  1.0, 1.122, 1.26, 1.498, 1.682,
  2.0, 2.245, 2.52, 2.997, 3.364,
  3.564, 3.775, 4.0
];

type PitchedAudioService = IAudioService & {
  playSound(key: AudioKey, pan?: number, pitchRate?: number): void;
};

type FastEventProcessor = {
  processFastEvents: (callback: (id: number, a1: number, a2: number, a3: number, a4: number) => void) => void;
};

function hasFastEventProcessor(events: IGameEventService): events is IGameEventService & FastEventProcessor {
  return 'processFastEvents' in events && typeof (events as Partial<FastEventProcessor>).processFastEvents === 'function';
}

export class AudioDirector implements IGameSystem {
  private _isPurging: boolean = false;
  private _isZen: boolean = false;
  private unsubs: (() => void)[] = [];
  private readonly handleFastEvent = (id: number, a1: number, a2: number, a3: number): void => {
    if (id === FastEventType.PLAY_SOUND) {
      const key = SOUND_LOOKUP[a1 as SoundCode];
      if (key) {
        const pan = this.calculatePan(a2 / FLOAT_SCALAR);
        const pitchRate = a3 > 0 ? a3 / FLOAT_SCALAR : 1.0;
        this.playPitched(key as AudioKey, pan, pitchRate);
      }
    } else if (id === FastEventType.DUCK_MUSIC) {
      this.audio.duckMusic(a1 / FLOAT_SCALAR, a2 / FLOAT_SCALAR);
    }
  };
  
  constructor(
    private panelSystem: IPanelSystem,
    private events: IGameEventService, 
    private audio: IAudioService
  ) {
    this.setupSubscriptions();
  }

  private playPitched(key: AudioKey, pan: number = 0, pitchRate: number = 1.0) {
    (this.audio as PitchedAudioService).playSound(key, pan, pitchRate);
  }

  private setupSubscriptions() {
    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_HEALED, (p) => {
        this.playSpatial(p.id, 'loop_heal');
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        if (p.x !== undefined) this.audio.playSound('fx_reboot_success', this.calculatePan(p.x));
        else this.playSpatial(p.id, 'fx_reboot_success');
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        this.playSpatial(p.id, 'fx_impact_heavy');
        this.audio.duckMusic(0.8, 1.5); 
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PLAYER_HIT, (p) => {
        const intensity = p.damage > 5 ? 0.8 : 0.6;
        const duration = p.damage > 5 ? 1.0 : 0.5;
        this.audio.duckMusic(intensity, duration);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ENEMY_DESTROYED, (p) => {
        const combo = Math.max(1, Math.floor(GameStream.get('COMBO') || 1));
        const idx = Math.min(PENTATONIC_RATIOS.length - 1, combo - 1);
        const pitchRate = PENTATONIC_RATIOS[idx];
        this.playPitched('fx_kill_chime', this.calculatePan(p.x), pitchRate);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PLAYER_DASH, (p) => {
        this.playPitched('fx_dash_blink', this.calculatePan(p.toX), 1.0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.AEGIS_EMP_SHATTER, (p) => {
        this.playPitched('fx_shield_shatter', this.calculatePan(p.x), 1.0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        this.playPitched('fx_overdrive_activate', 0, 1.0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        this.playPitched('fx_boss_phase', this.calculatePan(p.x), 1.0);
        this.audio.duckMusic(0.7, 1.0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.SCENARIO_CHANGED, () => {
        this.playPitched('fx_scenario_alert', 0, 1.0);
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        this.playSpatial(p.id, 'fx_leech_hijack');
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_OVER, () => {
        this.audio.playSound('fx_player_death');
        this.audio.duckMusic(1.0, 3.0);
        this._isPurging = false;
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.UPGRADE_SELECTED, (p) => {
        const isGameOver = this.panelSystem.systemIntegrity <= 0;
        if (p.option === 'PURGE' && isGameOver) {
            this._isPurging = true;
        }
        this.audio.playSound('fx_level_up');
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ZEN_MODE_ENABLED, () => {
        this._isPurging = false;
        this._isZen = true; 
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_START, () => {
        this._isPurging = false;
        this._isZen = false;
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PLAY_SOUND, (p) => {
        const pan = p.x !== undefined ? this.calculatePan(p.x) : 0;
        this.playPitched(p.key as AudioKey, pan, p.pitchRate ?? 1.0);
    }));
  }

  update(_delta: number, _time: number): void {
    let integrity = this.panelSystem.systemIntegrity / 100;
    let timeConstant = 0.05; 

    if (this._isPurging) {
        integrity = 1.0;
        timeConstant = 2.0; 
    } else if (this._isZen) {
        integrity = 1.0;
    }

    // Call abstraction instead of casting to implementation
    this.audio.updateMasterFilter(integrity, timeConstant);

    if (hasFastEventProcessor(this.events)) {
        this.events.processFastEvents(this.handleFastEvent);
    }
  }

  private playSpatial(panelId: PanelId, key: AudioKey) {
      const rect = this.panelSystem.getPanelRect(panelId);
      const x = rect ? rect.x : 0;
      this.audio.playSound(key, this.calculatePan(x));
  }

  private calculatePan(worldX: number): number {
      const halfWidth = ViewportHelper.viewport.width / 2;
      if (halfWidth === 0) return 0;
      return Math.max(-1, Math.min(1, worldX / halfWidth));
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
  }
}
