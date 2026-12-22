import { EnemyDef } from './types';
import { PALETTE } from '@/engine/config/Palette';
import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';

export const ENEMIES: Record<EnemyType, EnemyDef> = {
  [EnemyTypes.DRILLER]: {
    id: EnemyTypes.DRILLER,
    health: 2, damage: 0.42, score: 100, xp: 10,
    ai: 'driller',
    physics: { radius: 0.4, mass: 1.0, friction: 0.0 },
    visual: { 
      // Electric blue-indigo (violet / magenta belong to enemy bullets only)
      model: 'CONE', color: PALETTE.ENEMY.DRILLER, scale: [1, 1, 1], material: 'ENEMY_BASE',
      height: 0.64, radius: 0.24, segments: 4
    },
    params: { spawnOffset: 0.32, spawnDuration: 0.4, approachSpeed: 8.0, approachStopDist: 1.2, drillInterval: 0.14 },
    deathFX: 'EXPLOSION_PURPLE', deathFXDir: 'EXPLOSION_PURPLE_DIR'
  },
  [EnemyTypes.KAMIKAZE]: {
    id: EnemyTypes.KAMIKAZE,
    health: 5, damage: 3, score: 200, xp: 20,
    ai: 'kamikaze',
    physics: { radius: 0.7, mass: 0.8, friction: 0.0 },
    visual: { 
      model: 'ICOSA', color: PALETTE.ENEMY.KAMIKAZE, scale: [1, 1, 1], material: 'ENEMY_BASE', radius: 0.69, detail: 0 
    },
    params: { spawnDuration: 0.4, spinSpeed: 10.0, moveSpeed: 9.6 },
    deathFX: 'EXPLOSION_RED', deathFXDir: 'EXPLOSION_RED_DIR'
  },
  [EnemyTypes.HUNTER]: {
    id: EnemyTypes.HUNTER,
    health: 6, damage: 3, score: 300, xp: 30,
    ai: 'hunter',
    physics: { radius: 0.74, mass: 1.2, friction: 0.0 },
    visual: { 
      model: 'CUSTOM_HUNTER', color: PALETTE.ENEMY.HUNTER, scale: [1, 1, 1], material: 'ENEMY_BASE'
    },
    params: { spawnDuration: 0.45, roamSpeed: 12.0, roamPadding: 1.0, aimDuration: 1.2, projectileSpeed: 16.0, cooldownMin: 0.3, cooldownMax: 0.6 },
    deathFX: 'EXPLOSION_YELLOW', deathFXDir: 'EXPLOSION_YELLOW_DIR'
  },
  [EnemyTypes.DAEMON]: {
    id: EnemyTypes.DAEMON,
    health: 100, damage: 0, score: 0, xp: 0,
    ai: 'daemon',
    physics: { radius: 0.6, mass: 5.0, friction: 0.0 },
    visual: { 
      model: 'OCTA', color: PALETTE.PICKUP.PRIMARY, scale: [1, 1, 1], material: 'ENEMY_BASE'
    },
    params: { spawnDuration: 0.45, chargeDuration: 2.0, fireSpeed: 35.0, fireDamage: 20, waitDuration: 0.5 },
    deathFX: 'IMPACT_WHITE', deathFXDir: 'IMPACT_WHITE'
  },
  [EnemyTypes.AEGIS]: {
    id: EnemyTypes.AEGIS,
    health: 8, damage: 2, score: 450, xp: 40,
    ai: EnemyTypes.AEGIS,
    physics: { radius: 0.9, mass: 2.0, friction: 0.0 },
    visual: {
      // Cobalt bulwark (cyan / white-cyan is reserved for the player ship)
      model: 'CYLINDER', color: PALETTE.ENEMY.AEGIS, scale: [1.3, 1.3, 1.3], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.45,
      orbitMinDist: 6.5,
      orbitMaxDist: 9.0,
      orbitSpeed: 5.5,
      tetherRange: 9.0,
      maxTethers: 4,
      shieldAmount: 3,
      spinSpeed: 2.4
    },
    deathFX: 'EXPLOSION_CYAN', deathFXDir: 'EXPLOSION_CYAN'
  },
  [EnemyTypes.MITOSIS]: {
    id: EnemyTypes.MITOSIS,
    health: 6, damage: 2, score: 350, xp: 30,
    ai: EnemyTypes.MITOSIS,
    physics: { radius: 0.78, mass: 1.4, friction: 0.0 },
    visual: {
      model: 'OCTA', color: PALETTE.ENEMY.MITOSIS, scale: [1.1, 1.1, 1.1], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.4,
      moveSpeed: 7.5,
      waveAmp: 3.5,
      waveFreq: 3.2,
      spinSpeed: 4.0
    },
    deathFX: 'EXPLOSION_CHARTREUSE', deathFXDir: 'EXPLOSION_CHARTREUSE'
  },
  [EnemyTypes.MITOSIS_SHARD]: {
    id: EnemyTypes.MITOSIS_SHARD,
    health: 2, damage: 1, score: 100, xp: 10,
    ai: EnemyTypes.MITOSIS_SHARD,
    physics: { radius: 0.42, mass: 0.5, friction: 0.0 },
    visual: {
      model: 'OCTA', color: PALETTE.CHARTREUSE.SHARD, scale: [0.55, 0.55, 0.55], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.3,
      moveSpeed: 13.5,
      waveAmp: 1.6,
      waveFreq: 5.5,
      spinSpeed: 9.0
    },
    deathFX: 'EXPLOSION_CHARTREUSE', deathFXDir: 'EXPLOSION_CHARTREUSE'
  },
  [EnemyTypes.SPLICER]: {
    id: EnemyTypes.SPLICER,
    health: 11, damage: 3, score: 500, xp: 45,
    ai: EnemyTypes.SPLICER,
    physics: { radius: 0.75, mass: 1.5, friction: 0.0 },
    visual: {
      // Spring green lance (was magenta: pink/magenta now belongs to enemy bullets only)
      model: 'CONE', color: PALETTE.ENEMY.SPLICER, scale: [1.35, 1.35, 1.35], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.25,
      anchorMinDist: 10.0,
      anchorMaxDist: 13.0,
      moveSpeed: 7.5,
      lockDuration: 0.55,
      lockedDuration: 0.50,
      beamDuration: 0.36,
      cooldownDuration: 0.72,
      beamLength: 42.0,
      playerDamage: 3,
      panelDamage: 5
    },
    deathFX: 'EXPLOSION_MAGENTA', deathFXDir: 'EXPLOSION_MAGENTA'
  },
  [EnemyTypes.LEECH]: {
    id: EnemyTypes.LEECH,
    health: 11, damage: 1.5, score: 550, xp: 50,
    ai: EnemyTypes.LEECH,
    physics: { radius: 0.72, mass: 1.8, friction: 0.0 },
    visual: {
      // Hijack amber: the hijacker wears the hijack colour (#FF9F1A everywhere)
      model: 'TORUS', color: PALETTE.ENEMY.LEECH, scale: [1.15, 1.15, 1.15], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.25,
      moveSpeed: 14.0,
      drainPerSec: 2.5,
      pulseInterval: 2.4,
      pulseSpeed: 9.5,
      spinSpeed: 4.5
    },
    deathFX: 'EXPLOSION_YELLOW', deathFXDir: 'EXPLOSION_YELLOW_DIR'
  },
  [EnemyTypes.BOSS_OVERLORD]: {
    id: EnemyTypes.BOSS_OVERLORD,
    health: 1500, damage: 4, score: 5000, xp: 250,
    ai: EnemyTypes.BOSS_OVERLORD,
    physics: { radius: 1.75, mass: 20.0, friction: 0.0 },
    visual: {
      // Obsidian / crimson shell with molten core (BOSS_CORE shader); never purple / magenta
      model: 'ICOSA', color: PALETTE.ENEMY.BOSS, scale: [2.2, 2.2, 2.2], material: 'ENEMY_BASE'
    },
    params: {
      spawnDuration: 0.45,
      anchorY: 2.6,
      fig8AmpX: 6.5,
      fig8AmpY: 1.4,
      spiralInterval: 0.62,
      addInterval: 6.0,
      dashTelegraph: 0.65,
      dashSpeed: 25.0,
      spinSpeed: 1.8
    },
    deathFX: 'EXPLOSION_RED', deathFXDir: 'EXPLOSION_RED_DIR'
  }
};
