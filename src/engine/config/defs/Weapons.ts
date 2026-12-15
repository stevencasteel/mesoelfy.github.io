import { WeaponDef } from './types';
import { Tag } from '@/engine/ecs/types';
import { PALETTE } from '@/engine/config/Palette';
import { WeaponIDs } from '@/engine/config/Identifiers';

const SPITTER_SCALE: [number, number, number] = [0.30, 1.05, 0.30];
const SNIFFER_SCALE: [number, number, number] = [0.38, 0.92, 0.38];

export const WEAPONS: Record<string, WeaponDef> = {
  [WeaponIDs.PLAYER_SPITTER]: {
    id: WeaponIDs.PLAYER_SPITTER,
    damage: 1, speed: 50, life: 1.5,
    visual: { model: 'SPHERE', color: '#5EFF9E', scale: SPITTER_SCALE, material: 'PROJECTILE_PLAYER' },
    behavior: { faceVelocity: true },
    tags: [Tag.PROJECTILE, Tag.PLAYER]
  },
  [WeaponIDs.PLAYER_SNIFFER]: {
    id: WeaponIDs.PLAYER_SNIFFER,
    damage: 1, speed: 24, life: 3.0,
    visual: { model: 'SPHERE', color: '#00F5FF', scale: SNIFFER_SCALE, material: 'PROJECTILE_PLAYER' },
    behavior: { faceVelocity: true, homing: true },
    tags: [Tag.PROJECTILE, Tag.PLAYER]
  },
  [WeaponIDs.PLAYER_PURGE]: {
    id: WeaponIDs.PLAYER_PURGE,
    damage: 50, speed: 24, life: 2.4,
    visual: { model: 'SPHERE', color: PALETTE.ORANGE.BRIGHT, scale: [0.85, 0.85, 0.85], material: 'PROJECTILE_PLAYER' },
    behavior: { faceVelocity: false },
    tags: [Tag.PROJECTILE, Tag.PLAYER]
  },
  [WeaponIDs.ENEMY_HUNTER]: {
    id: WeaponIDs.ENEMY_HUNTER,
    damage: 3, // Was 10 (half the player's HP per hit); post-hit i-frames make 3 a real threat
    speed: 16.0, // UPDATED: Increased to 16.0
    life: 6.5,   // UPDATED: Increased by 30% (5.0 * 1.3)
    // Hostile projectile language: hot white core + red / magenta rim (never yellow = pickup)
    visual: { model: 'SPHERE', color: PALETTE.HOSTILE.RED, scale: [0.48, 0.48, 0.48], material: 'PROJECTILE_HUNTER' },
    behavior: { faceVelocity: true, spinSpeed: 7.5 },
    tags: [Tag.PROJECTILE, Tag.ENEMY]
  },
  [WeaponIDs.DAEMON_ORB]: {
    id: WeaponIDs.DAEMON_ORB,
    damage: 20, speed: 35, life: 2.0,
    // Friendly daemon shot: player cyan-white family (pink/magenta is reserved for enemy bullets)
    visual: { model: 'SPHERE', color: '#BFFBFF', scale: [0.54, 0.54, 0.54], material: 'PROJECTILE_PLAYER' },
    behavior: { faceVelocity: false },
    tags: [Tag.PROJECTILE, Tag.PLAYER]
  },
  [WeaponIDs.LEECH_PULSE]: {
    id: WeaponIDs.LEECH_PULSE,
    damage: 2, speed: 9.0, life: 5.0,
    visual: { model: 'SPHERE', color: PALETTE.HOSTILE.RED, scale: [0.48, 0.48, 0.48], material: 'PROJECTILE_ENEMY', radius: 0.36 },
    behavior: { faceVelocity: false, spinSpeed: 6.0 },
    tags: [Tag.PROJECTILE, Tag.ENEMY]
  },
  [WeaponIDs.BOSS_ORB]: {
    id: WeaponIDs.BOSS_ORB,
    damage: 3, speed: 11.0, life: 6.0,
    visual: { model: 'SPHERE', color: PALETTE.HOSTILE.RED, scale: [0.62, 0.62, 0.62], material: 'PROJECTILE_HUNTER', radius: 0.44 },
    behavior: { faceVelocity: false, spinSpeed: 7.0 },
    tags: [Tag.PROJECTILE, Tag.ENEMY]
  },
  [WeaponIDs.BOSS_ORB_SOLID]: {
    id: WeaponIDs.BOSS_ORB_SOLID,
    damage: 4, speed: 10.5, life: 6.5,
    visual: { model: 'SPHERE', color: PALETTE.HOSTILE.MAGENTA, scale: [0.72, 0.72, 0.72], material: 'PROJECTILE_ENEMY', radius: 0.48 },
    behavior: { faceVelocity: false, spinSpeed: 9.0 },
    tags: [Tag.PROJECTILE, Tag.ENEMY]
  }
};
