import { IGameSystem, IPanelSystem, IGameEventService } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { HealthSystem } from './HealthSystem';
import { ProgressionSystem } from './ProgressionSystem';
import { GameStream } from '@/engine/state/GameStream';

export class StateSyncSystem implements IGameSystem {
  private cache = {
    integrity: -1,
    score: -1,
    xp: -1,
    xpNext: -1,
    level: -1,
    combo: -1,
    comboTimer: -1,
    overdrive: -1,
  };

  constructor(
    private healthSys: HealthSystem,
    private progSys: ProgressionSystem,
    private panelSys: IPanelSystem,
    private events: IGameEventService
  ) {}

  update(_delta: number, _time: number): void {
    this.syncHealth();
    this.syncProgression();
    this.syncIntegrity();
  }

  private syncHealth() {
    // GameStream.set() is a no-op when unchanged, so write-through is cheap and can never
    // drift from the HealthSystem source of truth (e.g. after an external stream write).
    GameStream.set('PLAYER_HEALTH', this.healthSys.playerHealth);
    GameStream.set('PLAYER_MAX_HEALTH', this.healthSys.maxPlayerHealth);
    GameStream.set('PLAYER_REBOOT', this.healthSys.playerRebootProgress);
    // Quantize i-frames to 1/60s steps so listeners aren't spammed with float noise
    const invuln = this.healthSys.playerHealth > 0
      ? Math.round(this.healthSys.hitInvulnTimer * 60) / 60
      : 0;
    GameStream.set('PLAYER_INVULN', invuln);
  }

  private syncProgression() {
    const score = this.progSys.score;
    const xp = this.progSys.xp;
    const level = this.progSys.level;
    const next = this.progSys.xpToNextLevel;
    const combo = this.progSys.combo;
    const comboTimer =
      this.progSys.comboTimer > 0
        ? Math.max(
            0,
            Math.min(
              1,
              this.progSys.comboTimer / Math.max(0.001, this.progSys.comboMaxDuration)
            )
          )
        : 0;
    const overdrive =
      GameStream.get('OVERDRIVE_ACTIVE') > 0
        ? GameStream.get('OVERDRIVE')
        : this.progSys.overdrive;

    if (score !== this.cache.score) {
      GameStream.set('SCORE', score);
      this.events.emit(GameEvents.CMD_SET_SCORE, { score });
      this.cache.score = score;
    }

    if (xp !== this.cache.xp || level !== this.cache.level || next !== this.cache.xpNext) {
      GameStream.set('XP', xp);
      GameStream.set('XP_NEXT', next);
      GameStream.set('LEVEL', level);

      this.cache.xp = xp;
      this.cache.level = level;
      this.cache.xpNext = next;
    }

    if (combo !== this.cache.combo) {
      GameStream.set('COMBO', combo);
      this.cache.combo = combo;
    }

    if (comboTimer !== this.cache.comboTimer) {
      GameStream.set('COMBO_TIMER', comboTimer);
      this.cache.comboTimer = comboTimer;
    }

    if (overdrive !== this.cache.overdrive) {
      GameStream.set('OVERDRIVE', overdrive);
      this.cache.overdrive = overdrive;
    }
  }

  private syncIntegrity() {
    const integrity = this.panelSys.systemIntegrity;
    if (integrity !== this.cache.integrity) {
      GameStream.set('SYSTEM_INTEGRITY', integrity);
      this.cache.integrity = integrity;
    }
  }

  teardown(): void {}
}
