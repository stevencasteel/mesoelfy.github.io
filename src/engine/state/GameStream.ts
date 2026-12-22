export type StreamKey = 
  | 'PLAYER_HEALTH' 
  | 'PLAYER_MAX_HEALTH' 
  | 'PLAYER_REBOOT' 
  /** Seconds of post-hit invulnerability remaining (0 = vulnerable). */
  | 'PLAYER_INVULN'
  | 'SYSTEM_INTEGRITY' 
  | 'SCORE' 
  | 'XP' 
  | 'XP_NEXT' 
  | 'LEVEL'
  | 'COMBO'
  | 'COMBO_TIMER'
  | 'OVERDRIVE'
  | 'OVERDRIVE_ACTIVE'
  | 'DASH_COOLDOWN'
  | 'SCENARIO_INDEX'
  /** 1 while a run is live (not title / browse). */
  | 'RUN_ACTIVE'
  /** Seconds of fighting in the current run. */
  | 'RUN_TIME'
  | 'SECTOR'
  | 'BOSS_HP'
  | 'BOSS_MAX_HP'
  | 'BOSS_PHASE'
  | 'PLAYER_INTERACTION_STATE'
  | 'PLAYER_PURGE_ACTIVE'
  | 'PANEL_HEALTH_IDENTITY'
  | 'PANEL_HEALTH_SOCIAL'
  | 'PANEL_HEALTH_FEED'
  | 'PANEL_HEALTH_ART'
  | 'PANEL_HEALTH_VIDEO'
  | 'PANEL_DEAD_IDENTITY'
  | 'PANEL_DEAD_SOCIAL'
  | 'PANEL_DEAD_FEED'
  | 'PANEL_DEAD_ART'
  | 'PANEL_DEAD_VIDEO'
  | 'PANEL_HIJACKED_IDENTITY'
  | 'PANEL_HIJACKED_SOCIAL'
  | 'PANEL_HIJACKED_FEED'
  | 'PANEL_HIJACKED_ART'
  | 'PANEL_HIJACKED_VIDEO'
  | 'PANEL_OVERCLOCK_IDENTITY'
  | 'PANEL_OVERCLOCK_SOCIAL'
  | 'PANEL_OVERCLOCK_FEED'
  | 'PANEL_OVERCLOCK_ART'
  | 'PANEL_OVERCLOCK_VIDEO';

type Listener = (val: number) => void;

class GameStreamService {
  private values = new Map<StreamKey, number>();
  private listeners = new Map<StreamKey, Set<Listener>>();

  constructor() {
    this.values.set('PLAYER_HEALTH', 100);
    this.values.set('PLAYER_MAX_HEALTH', 100);
    this.values.set('SYSTEM_INTEGRITY', 100);
    this.values.set('SCORE', 0);
    this.values.set('XP', 0);
    this.values.set('XP_NEXT', 100);
    this.values.set('LEVEL', 1);
    this.values.set('COMBO', 1);
    this.values.set('COMBO_TIMER', 0);
    this.values.set('OVERDRIVE', 0);
    this.values.set('OVERDRIVE_ACTIVE', 0);
    this.values.set('DASH_COOLDOWN', 0);
    this.values.set('SCENARIO_INDEX', 0);
    this.values.set('RUN_ACTIVE', 0);
    this.values.set('RUN_TIME', 0);
    this.values.set('SECTOR', 1);
    this.values.set('BOSS_HP', 0);
    this.values.set('BOSS_MAX_HP', 0);
    this.values.set('BOSS_PHASE', 0);
    this.values.set('PLAYER_REBOOT', 0);
    this.values.set('PLAYER_INVULN', 0);
    this.values.set('PLAYER_INTERACTION_STATE', 0);
    this.values.set('PLAYER_PURGE_ACTIVE', 0);
    
    this.values.set('PANEL_HEALTH_IDENTITY', 100);
    this.values.set('PANEL_HEALTH_SOCIAL', 100);
    this.values.set('PANEL_HEALTH_FEED', 100);
    this.values.set('PANEL_HEALTH_ART', 100);
    this.values.set('PANEL_HEALTH_VIDEO', 100);

    this.values.set('PANEL_DEAD_IDENTITY', 0);
    this.values.set('PANEL_DEAD_SOCIAL', 0);
    this.values.set('PANEL_DEAD_FEED', 0);
    this.values.set('PANEL_DEAD_ART', 0);
    this.values.set('PANEL_DEAD_VIDEO', 0);

    this.values.set('PANEL_HIJACKED_IDENTITY', 0);
    this.values.set('PANEL_HIJACKED_SOCIAL', 0);
    this.values.set('PANEL_HIJACKED_FEED', 0);
    this.values.set('PANEL_HIJACKED_ART', 0);
    this.values.set('PANEL_HIJACKED_VIDEO', 0);

    this.values.set('PANEL_OVERCLOCK_IDENTITY', 0);
    this.values.set('PANEL_OVERCLOCK_SOCIAL', 0);
    this.values.set('PANEL_OVERCLOCK_FEED', 0);
    this.values.set('PANEL_OVERCLOCK_ART', 0);
    this.values.set('PANEL_OVERCLOCK_VIDEO', 0);
  }

  public set(key: StreamKey, value: number) {
    if (this.values.get(key) === value) return;
    this.values.set(key, value);
    const subs = this.listeners.get(key);
    if (subs) subs.forEach(fn => fn(value));
  }

  public get(key: StreamKey): number {
    return this.values.get(key) || 0;
  }

  public subscribe(key: StreamKey, callback: Listener): () => void {
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key)!.add(callback);
    callback(this.get(key));
    return () => {
      const subs = this.listeners.get(key);
      if (subs) subs.delete(callback);
    };
  }
}

export const GameStream = new GameStreamService();
