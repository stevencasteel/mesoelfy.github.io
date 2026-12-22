import { IGameSystem, IGameEventService } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PLAYER_CONFIG } from '@/engine/config/PlayerConfig';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';
import { getActiveScenarioModifiers } from '@/engine/config/Scenarios';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { runModifiers } from '@/engine/run/runModifiers';

const BASE_COMBO_DURATION = 3.5;
const FEED_COMBO_BONUS = 1.5;
const MAX_COMBO = 16;
const OVERDRIVE_NORMAL_GAIN = 4;
const OVERDRIVE_ELITE_GAIN = 12;

/** Overlord hits: score per HP of damage (x combo, VIDEO buff, stage score mult). */
const BOSS_SCORE_PER_HP = 10;
/** Every this much boss damage extends the combo chain by one link. */
const BOSS_DAMAGE_PER_COMBO_LINK = 8;
/** Phase-break bonus per phase reached (PHASE II = 2x, PHASE III = 3x), x combo. */
const BOSS_PHASE_BREAK_BONUS = 1500;
const BOSS_PHASE_BREAK_COMBO_LINKS = 2;

const ELITE_OR_BOSS_TYPES = new Set<string>([
  EnemyTypes.AEGIS,
  EnemyTypes.MITOSIS,
  EnemyTypes.SPLICER,
  EnemyTypes.LEECH,
  EnemyTypes.BOSS_OVERLORD,
]);

export class ProgressionSystem implements IGameSystem {
  private static active: ProgressionSystem | null = null;

  public score: number = 0;
  public xp: number = 0;
  public level: number = 1;
  public xpToNextLevel: number = PLAYER_CONFIG.baseXpRequirement;
  public combo: number = 1;
  public comboTimer: number = 0;
  public comboMaxDuration: number = BASE_COMBO_DURATION;
  public overdrive: number = 0;

  private unsubs: (() => void)[] = [];
  private bossDamageChain = 0;

  /** Combat hook: the Overlord took `damage` HP from the player's fire. */
  public static onBossDamaged(damage: number): void {
    ProgressionSystem.active?.awardBossDamage(damage);
  }

  constructor(private events: IGameEventService) {
    ProgressionSystem.active = this;
    this.unsubs.push(
      GameStream.subscribe('OVERDRIVE', (val) => {
        this.overdrive = val;
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.ENEMY_DESTROYED, (payload) => {
        const def = ENEMIES[payload.type as EnemyType];
        const baseScore = def ? def.score : 100;
        const baseXp = def ? def.xp : 10;

        // Combo progression (1 -> 16)
        if (this.comboTimer > 0) {
          this.combo = Math.min(MAX_COMBO, this.combo + 1);
        } else {
          this.combo = 1;
        }

        const feedOnline = this.isPanelOnline('FEED');
        const videoOnline = this.isPanelOnline('VIDEO');
        const scenarioMods = getActiveScenarioModifiers();

        this.comboMaxDuration =
          BASE_COMBO_DURATION + (feedOnline ? FEED_COMBO_BONUS : 0);
        this.comboTimer = this.comboMaxDuration;

        // Sync combo immediately so AudioDirector pentatonic chime reads current combo
        GameStream.set('COMBO', this.combo);
        GameStream.set('COMBO_TIMER', 1);

        // Score with combo, VIDEO passive buff (+25%), and scenario score multiplier
        const videoBuffMult = videoOnline ? 1.25 : 1.0;
        const scenarioScoreMult = scenarioMods.scoreMult;
        const gainedScore = Math.round(
          baseScore * this.combo * videoBuffMult * scenarioScoreMult
        );
        if (gainedScore > 0) {
          this.addScore(gainedScore);
        }

        // XP with FEED passive buff (+25%) and scenario XP multiplier
        const feedXpMult = feedOnline ? 1.25 : 1.0;
        const gainedXp = Math.round(baseXp * feedXpMult * scenarioMods.xpMult);
        if (gainedXp > 0) {
          this.addXp(gainedXp);
        }

        // Overdrive gain (+4 normal / +12 elite or boss), paused while Overdrive is draining
        if (GameStream.get('OVERDRIVE_ACTIVE') === 0) {
          const baseOd = ELITE_OR_BOSS_TYPES.has(payload.type)
            ? OVERDRIVE_ELITE_GAIN
            : OVERDRIVE_NORMAL_GAIN;
          const odGain = Math.round(baseOd * scenarioMods.overdriveMult * runModifiers.overdriveGainMult);
          const currentOd = GameStream.get('OVERDRIVE');
          this.overdrive = Math.min(100, currentOd + odGain);
          GameStream.set('OVERDRIVE', this.overdrive);
        }
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        // PHASE I is the entrance announcement; every later phase is a break worth a big bonus
        if (p.phase < 2) return;
        this.extendCombo(BOSS_PHASE_BREAK_COMBO_LINKS);
        const bonus = Math.round(
          BOSS_PHASE_BREAK_BONUS * p.phase * this.combo * this.getScoreMult()
        );
        this.addScore(bonus);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PLAYER_HIT, () => {
        this.combo = 1;
        this.comboTimer = 0;
        GameStream.set('COMBO', 1);
        GameStream.set('COMBO_TIMER', 0);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GRANT_UPGRADE_POINTS, (payload) => {
        const amount = Math.max(0, Math.floor(payload.amount));
        if (amount > 0) {
          useGameStore.setState((s) => ({
            upgradePoints: s.upgradePoints + amount,
          }));
        }
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GAME_START, () => {
        this.reset();
      })
    );

    this.reset();
  }

  update(delta: number, _time: number): void {
    this.overdrive = GameStream.get('OVERDRIVE');

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - delta);
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
        GameStream.set('COMBO', 1);
        GameStream.set('COMBO_TIMER', 0);
      } else {
        const normalized = Math.max(
          0,
          Math.min(1, this.comboTimer / Math.max(0.001, this.comboMaxDuration))
        );
        GameStream.set('COMBO_TIMER', normalized);
      }
    }
  }

  /**
   * Overlord damage pays out continuously: score per HP (x combo) and the hits keep the combo
   * alive, adding a chain link every BOSS_DAMAGE_PER_COMBO_LINK HP. No allocations (hot path).
   */
  public awardBossDamage(damage: number): void {
    if (!(damage > 0)) return;
    this.bossDamageChain += damage;
    let links = 0;
    while (this.bossDamageChain >= BOSS_DAMAGE_PER_COMBO_LINK) {
      this.bossDamageChain -= BOSS_DAMAGE_PER_COMBO_LINK;
      links++;
    }
    this.extendCombo(links);
    const gained = Math.round(damage * BOSS_SCORE_PER_HP * this.combo * this.getScoreMult());
    if (gained > 0) this.addScore(gained);
  }

  /** Refreshes the combo window and adds `links` to the multiplier (capped). */
  private extendCombo(links: number): void {
    if (links > 0) this.combo = Math.min(MAX_COMBO, this.combo + links);
    this.comboMaxDuration =
      BASE_COMBO_DURATION + (this.isPanelOnline('FEED') ? FEED_COMBO_BONUS : 0);
    this.comboTimer = this.comboMaxDuration;
    GameStream.set('COMBO', this.combo);
    GameStream.set('COMBO_TIMER', 1);
  }

  private getScoreMult(): number {
    const videoBuffMult = this.isPanelOnline('VIDEO') ? 1.25 : 1.0;
    return videoBuffMult * getActiveScenarioModifiers().scoreMult;
  }

  private isPanelOnline(panel: 'FEED' | 'VIDEO'): boolean {
    return (
      GameStream.get(`PANEL_DEAD_${panel}` as StreamKey) === 0 &&
      GameStream.get(`PANEL_HIJACKED_${panel}` as StreamKey) === 0 &&
      GameStream.get(`PANEL_HEALTH_${panel}` as StreamKey) > 0
    );
  }

  public addScore(amount: number) {
    this.score += amount;
  }

  public addXp(amount: number) {
    this.xp += amount;
    while (this.xp >= this.xpToNextLevel) {
      this.xp -= this.xpToNextLevel;
      this.level++;
      this.xpToNextLevel = Math.floor(
        this.xpToNextLevel * PLAYER_CONFIG.xpScalingFactor
      );

      // Emitting this allows the UI to safely increment points without desync
      this.events.emit(GameEvents.THREAT_LEVEL_UP, { level: this.level });
    }
  }

  public reset() {
    this.score = 0;
    this.xp = 0;
    this.level = 1;
    this.xpToNextLevel = PLAYER_CONFIG.baseXpRequirement;
    this.combo = 1;
    this.comboTimer = 0;
    this.comboMaxDuration = BASE_COMBO_DURATION;
    this.overdrive = 0;
    this.bossDamageChain = 0;
    GameStream.set('COMBO', 1);
    GameStream.set('COMBO_TIMER', 0);
    GameStream.set('OVERDRIVE', 0);
  }

  teardown(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    if (ProgressionSystem.active === this) ProgressionSystem.active = null;
  }
}
