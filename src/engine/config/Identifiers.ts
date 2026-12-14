import { GameEvents as Events } from '@/engine/signals/GameEvents';

export const EnemyTypes = {
  DRILLER: 'driller',
  KAMIKAZE: 'kamikaze',
  HUNTER: 'hunter',
  DAEMON: 'daemon',
  AEGIS: 'aegis',
  MITOSIS: 'mitosis',
  MITOSIS_SHARD: 'mitosis_shard',
  SPLICER: 'splicer',
  LEECH: 'leech',
  BOSS_OVERLORD: 'boss_overlord',
} as const;

export const WeaponIDs = {
  PLAYER_SPITTER: 'PLAYER_SPITTER', 
  PLAYER_SNIFFER: 'PLAYER_SNIFFER',
  PLAYER_PURGE: 'PLAYER_PURGE', 
  ENEMY_HUNTER: 'ENEMY_HUNTER',
  DAEMON_ORB: 'DAEMON_ORB',
  LEECH_PULSE: 'LEECH_PULSE',
  BOSS_ORB: 'BOSS_ORB',
  BOSS_ORB_SOLID: 'BOSS_ORB_SOLID',
} as const;

export const ArchetypeIDs = {
  PLAYER: 'PLAYER',
  ...EnemyTypes,
  ...WeaponIDs
} as const;

export type EnemyType = typeof EnemyTypes[keyof typeof EnemyTypes];
export type WeaponID = typeof WeaponIDs[keyof typeof WeaponIDs];
export type ArchetypeID = typeof ArchetypeIDs[keyof typeof ArchetypeIDs];

export const GameEvents = Events;
