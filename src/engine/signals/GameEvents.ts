import { PanelId } from '@/engine/config/PanelConfig';
import { SpitterState, SnifferState } from '@/engine/types/game.types';

export enum GameEvents {
  PLAYER_FIRED = 'PLAYER_FIRED',
  PLAYER_HIT = 'PLAYER_HIT',
  PLAYER_DIED = 'PLAYER_DIED',
  PLAYER_REVIVED = 'PLAYER_REVIVED',
  ENEMY_SPAWNED = 'ENEMY_SPAWNED',
  ENEMY_DAMAGED = 'ENEMY_DAMAGED',
  ENEMY_DESTROYED = 'ENEMY_DESTROYED',
  PROJECTILE_CLASH = 'PROJECTILE_CLASH',
  
  PANEL_DAMAGED = 'PANEL_DAMAGED',
  PANEL_HEALED = 'PANEL_HEALED',
  PANEL_RESTORED = 'PANEL_RESTORED',
  PANEL_DESTROYED = 'PANEL_DESTROYED',
  
  GAME_START = 'GAME_START',
  GAME_OVER = 'GAME_OVER',
  
  THREAT_LEVEL_UP = 'THREAT_LEVEL_UP',
  UPGRADE_SELECTED = 'UPGRADE_SELECTED',
  ZEN_MODE_ENABLED = 'ZEN_MODE_ENABLED',
  PURGE_COMPLETE = 'PURGE_COMPLETE',
  
  DEBUG_SPAWN = 'DEBUG_SPAWN',
  LOG_DEBUG = 'LOG_DEBUG',
  BOOT_LOG = 'BOOT_LOG',
  
  TRAUMA_ADDED = 'TRAUMA_ADDED',
  SPAWN_FX = 'SPAWN_FX',
  SPAWN_IMPACT = 'SPAWN_IMPACT',
  PLAY_SOUND = 'PLAY_SOUND',
  
  SPAWN_DAEMON = 'SPAWN_DAEMON',
  HEARTBEAT = 'HEARTBEAT',
  
  PLAYER_REBOOT_TICK = 'PLAYER_REBOOT_TICK',
  PLAYER_REBOOT_DECAY = 'PLAYER_REBOOT_DECAY',

  CMD_REGISTER_PANEL = 'CMD_REGISTER_PANEL',
  CMD_UNREGISTER_PANEL = 'CMD_UNREGISTER_PANEL',
  CMD_DAMAGE_PANEL = 'CMD_DAMAGE_PANEL',
  CMD_HEAL_PANEL = 'CMD_HEAL_PANEL',
  CMD_DECAY_PANEL = 'CMD_DECAY_PANEL',
  CMD_DESTROY_ALL_PANELS = 'CMD_DESTROY_ALL_PANELS',
  CMD_SET_INTERACTION_TARGET = 'CMD_SET_INTERACTION_TARGET',
  CMD_SET_SCORE = 'CMD_SET_SCORE',

  // 1000x Gameplay Overhaul Events
  SCENARIO_CHANGED = 'SCENARIO_CHANGED',
  SECTOR_CLEARED = 'SECTOR_CLEARED',
  BOSS_SPAWNED = 'BOSS_SPAWNED',
  BOSS_PHASE_CHANGED = 'BOSS_PHASE_CHANGED',
  BOSS_DEFEATED = 'BOSS_DEFEATED',
  /** Boss stage start: hull & panels restored before the Overlord fight (once per boss stage). */
  SECTOR_CLIMAX = 'SECTOR_CLIMAX',
  PANEL_HIJACKED = 'PANEL_HIJACKED',
  PANEL_PURGED = 'PANEL_PURGED',
  /**
   * Every panel was just repaired wholesale (arena restore / SECTOR_CLIMAX): panels are at full HP,
   * online and un-hijacked. UI must drop any held panel alert (OFFLINE / TAKING DAMAGE / HIJACKED)
   * and re-derive its status lines from the streams. Emitted BEFORE SECTOR_CLIMAX on a boss stage.
   */
  PANELS_RESET = 'PANELS_RESET',
  PANEL_OVERCLOCKED = 'PANEL_OVERCLOCKED',
  PLAYER_DASH = 'PLAYER_DASH',
  OVERDRIVE_ACTIVATED = 'OVERDRIVE_ACTIVATED',
  OVERDRIVE_ENDED = 'OVERDRIVE_ENDED',
  SHOCKWAVE = 'SHOCKWAVE',
  AEGIS_EMP_SHATTER = 'AEGIS_EMP_SHATTER',
  GRANT_UPGRADE_POINTS = 'GRANT_UPGRADE_POINTS',

  GLOBAL_STATE_SYNC = 'GLOBAL_STATE_SYNC',

  // Run lifecycle (see engine/run/useRunStore)
  RUN_START = 'RUN_START',
  RUN_STOP = 'RUN_STOP',
  RUN_NEXT_WAVE = 'RUN_NEXT_WAVE',
  WAVE_CLEARED = 'WAVE_CLEARED',
  RUN_WON = 'RUN_WON'
}

export type FXVariant = 
  | 'EXPLOSION_PURPLE' | 'EXPLOSION_YELLOW' | 'EXPLOSION_RED'
  | 'EXPLOSION_CYAN' | 'EXPLOSION_MAGENTA' | 'EXPLOSION_CHARTREUSE'
  | 'IMPACT_WHITE' | 'IMPACT_RED' | 'DRILL_SPARKS' | 'HUNTER_RECOIL'
  | 'CLASH_YELLOW' | 'REBOOT_HEAL' | 'PURGE_BLAST' | 'ENGINE_FLARE'
  | 'DASH_BURST' | 'EMP_SHATTER'
  | 'EXPLOSION_PURPLE_DIR' | 'EXPLOSION_YELLOW_DIR' | 'EXPLOSION_RED_DIR';

export interface GameEventPayloads {
  [GameEvents.PLAYER_FIRED]: { x: number; y: number; angle: number };
  [GameEvents.PLAYER_HIT]: { damage: number };
  [GameEvents.PLAYER_DIED]: { x: number; y: number };
  [GameEvents.PLAYER_REVIVED]: { health: number };
  [GameEvents.ENEMY_SPAWNED]: { type: string; id: number };
  [GameEvents.ENEMY_DAMAGED]: { id: number; damage?: number; type?: string };
  [GameEvents.ENEMY_DESTROYED]: { id: number; type: string; x: number; y: number; preventSplit?: boolean };
  [GameEvents.PROJECTILE_CLASH]: { x: number; y: number };
  [GameEvents.PANEL_DAMAGED]: { id: PanelId; amount: number; currentHealth: number; sourceX?: number; sourceY?: number };
  [GameEvents.PANEL_HEALED]: { id: PanelId; amount: number };
  [GameEvents.PANEL_RESTORED]: { id: PanelId; x?: number }; 
  [GameEvents.PANEL_DESTROYED]: { id: PanelId };
  [GameEvents.GAME_START]: null;
  [GameEvents.RUN_START]: null;
  [GameEvents.RUN_STOP]: null;
  [GameEvents.RUN_NEXT_WAVE]: { upgrade: string };
  [GameEvents.WAVE_CLEARED]: { wave: number; total: number };
  [GameEvents.RUN_WON]: null;
  [GameEvents.GAME_OVER]: { score: number };
  [GameEvents.THREAT_LEVEL_UP]: { level: number };
  [GameEvents.UPGRADE_SELECTED]: { option: string };
  [GameEvents.ZEN_MODE_ENABLED]: null;
  [GameEvents.PURGE_COMPLETE]: null;
  [GameEvents.DEBUG_SPAWN]: { type: string; count: number };
  [GameEvents.LOG_DEBUG]: { msg: string; source?: string };
  [GameEvents.BOOT_LOG]: { message: string };
  [GameEvents.TRAUMA_ADDED]: { amount: number };
  [GameEvents.SPAWN_FX]: { type: string; x: number; y: number; angle?: number };
  [GameEvents.SPAWN_IMPACT]: { x: number; y: number; hexColor: string; angle: number };
  [GameEvents.PLAY_SOUND]: { key: string; x?: number; pitchRate?: number };
  [GameEvents.SPAWN_DAEMON]: { temporary?: boolean; duration?: number } | null;
  [GameEvents.HEARTBEAT]: { urgency: number };
  [GameEvents.PLAYER_REBOOT_TICK]: { amount: number };
  [GameEvents.PLAYER_REBOOT_DECAY]: { amount: number };
  [GameEvents.CMD_REGISTER_PANEL]: { id: PanelId; element: HTMLElement };
  [GameEvents.CMD_UNREGISTER_PANEL]: { id: PanelId };
  [GameEvents.CMD_DAMAGE_PANEL]: { id: PanelId; amount: number; options?: import('@/engine/interfaces').DamageOptions };
  [GameEvents.CMD_HEAL_PANEL]: { id: PanelId; amount: number; sourceX?: number };
  [GameEvents.CMD_DECAY_PANEL]: { id: PanelId; amount: number };
  [GameEvents.CMD_DESTROY_ALL_PANELS]: null;
  [GameEvents.CMD_SET_INTERACTION_TARGET]: { id: PanelId | null };
  [GameEvents.CMD_SET_SCORE]: { score: number };

  [GameEvents.SCENARIO_CHANGED]: { id: string; index: number; total: number; label: string; tip: string; accentColor: string };
  [GameEvents.SECTOR_CLEARED]: { sector: number };
  /** `name` is the single canonical boss name ('OVERLORD_CORE') — UI logs should use it verbatim. */
  [GameEvents.BOSS_SPAWNED]: { id: number; maxHp: number; sector: number; name: string };
  [GameEvents.BOSS_PHASE_CHANGED]: { phase: number; label: string; x: number; y: number };
  [GameEvents.BOSS_DEFEATED]: { sector: number; x: number; y: number };
  /**
   * Emitted once when the BOSS_OVERLORD stage begins (natural hand-over or scenario jump), after the
   * climax protocol restored the hull to full and every panel to 100% (hijacks severed).
   * `label` is the canonical log line: '[SYS] SECTOR CLIMAX // HULL & PANELS RESTORED'.
   */
  [GameEvents.SECTOR_CLIMAX]: { sector: number; label: string };
  [GameEvents.PANEL_HIJACKED]: { id: PanelId; leechId: number };
  [GameEvents.PANEL_PURGED]: { id: PanelId };
  /** `restored` = panels that were OFFLINE right before the reset (all panels are now at 100). */
  [GameEvents.PANELS_RESET]: { reason: 'ARENA_RESTORED' | 'SECTOR_CLIMAX'; restored: PanelId[] };
  [GameEvents.PANEL_OVERCLOCKED]: { id: PanelId; duration: number; buffLabel: string };
  [GameEvents.PLAYER_DASH]: { fromX: number; fromY: number; toX: number; toY: number; clearedBullets: number };
  [GameEvents.OVERDRIVE_ACTIVATED]: { duration: number };
  [GameEvents.OVERDRIVE_ENDED]: null;
  [GameEvents.SHOCKWAVE]: { x: number; y: number; radius: number; color: string; intensity?: number };
  [GameEvents.AEGIS_EMP_SHATTER]: { x: number; y: number; radius: number };
  [GameEvents.GRANT_UPGRADE_POINTS]: { amount: number };
  
  [GameEvents.GLOBAL_STATE_SYNC]: {
    bootState: string;
    isZenMode: boolean;
    graphicsMode: string;
    debugFlags: { godMode: boolean; panelGodMode: boolean; peaceMode: boolean; timeScale: number; };
    weaponState: { spitter: SpitterState; sniffer: SnifferState; };
  };
}
