import { COLOR_SETS, PALETTE } from '../Palette';

export type VFXPattern = 'RADIAL' | 'DIRECTIONAL';

export interface VFXRingSpec {
  radius: number;
  life: number;
  thickness?: number;
  style?: number; // RING_STYLE_* (0 flash, 1 shock, 2 nova)
  color?: string; // defaults to the recipe's first colour
}

export interface VFXRecipe {
  pattern: VFXPattern;
  colors: string[];
  count: [number, number];
  speed: [number, number];
  life: [number, number];
  spread?: number;
  size?: [number, number];
  shape?: number;
  omniChance?: number;
  offsetRadius?: number; // Spawn distance from center
  embers?: [number, number]; // slow, long-lived flickering debris dots (GW density)
  glow?: number; // big soft additive glow dots at the origin (brief bloom)
  ring?: VFXRingSpec; // brief expanding flash ring
  flare?: VFXFlareSpec; // one bright 4-point star flare aligned with the recipe direction (muzzle flash)
}

export interface VFXFlareSpec {
  size: number;
  life: number;
  color: string;
}

/**
 * Kill debris in the enemy's own colours. It sits under the kill's star (VFXSystem.starburst), so it
 * is loose and quick: the star gives the shape, this gives the weight.
 */
const createExplosion = (
    colors: string[],
    isDirectional: boolean,
    counts: [number, number],
    speeds: [number, number]
): VFXRecipe => {
  const base: VFXRecipe = {
    pattern: 'RADIAL',
    colors,
    count: counts,
    speed: speeds,
    life: [0.24, 0.55],
    size: [0.5, 1.05],
    shape: 1,
    embers: [8, 13],
    glow: 2,
  };
  if (isDirectional) {
    return { ...base, pattern: 'DIRECTIONAL', spread: 1.85, omniChance: 0.3 };
  }
  return base;
};

// The one moment every colour is allowed at once: overdrive / purge
const PRISMATIC_COLORS = [
    '#FF2020', '#FF8000', '#FFE11A', '#80FF00', '#00FF60', '#00FFD0',
    '#00BFFF', '#2060FF', '#8040FF', '#E040FF', '#FFFFFF', '#FFFFFF'
];

// Reserved player identity accents (white-cyan core + #00F0FF halo)
const PLAYER_FX = ['#E8FFFF', '#00F0FF', '#7DF9FF'];

export const VFX_MANIFEST: Record<string, VFXRecipe> = {
  // Keys keep their old names: they are wired to the fast event bus codes
  'EXPLOSION_PURPLE':     createExplosion(COLOR_SETS.DRILLER, false, [18, 26], [8, 26]),
  'EXPLOSION_PURPLE_DIR': createExplosion(COLOR_SETS.DRILLER, true,  [18, 26], [8, 26]),
  'EXPLOSION_YELLOW':     createExplosion(COLOR_SETS.ORANGE, false, [22, 30], [10, 28]),
  'EXPLOSION_YELLOW_DIR': createExplosion(COLOR_SETS.ORANGE, true,  [22, 30], [10, 28]),
  'EXPLOSION_RED':        createExplosion(COLOR_SETS.KAMIKAZE, false, [28, 38], [12, 32]),
  'EXPLOSION_RED_DIR':    createExplosion(COLOR_SETS.KAMIKAZE, true,  [28, 38], [12, 32]),
  'EXPLOSION_CYAN':       createExplosion(COLOR_SETS.COBALT, false, [32, 44], [12, 32]),
  'EXPLOSION_MAGENTA':    createExplosion(COLOR_SETS.SPLICER, false, [32, 44], [12, 32]),
  'EXPLOSION_CHARTREUSE': createExplosion(COLOR_SETS.CHARTREUSE, false, [24, 32], [10, 28]),

  // Muzzle flashes in the player's reserved white-cyan identity
  'MUZZLE_FLASH': {
      pattern: 'DIRECTIONAL',
      colors: PLAYER_FX,
      count: [6, 9],
      speed: [14, 30],
      life: [0.07, 0.16],
      spread: 0.9,
      size: [0.6, 1.2],
      shape: 1,
      flare: { size: 1.35, life: 0.1, color: '#E8FFFF' }
  },
  // Overdrive = the player's own power: ice white-cyan + electric azure (never gold)
  'MUZZLE_FLASH_OVERDRIVE': {
      pattern: 'DIRECTIONAL',
      colors: [PALETTE.MONO.WHITE, '#00F0FF', PALETTE.OVERDRIVE.DEEP],
      count: [7, 11],
      speed: [18, 34],
      life: [0.08, 0.17],
      spread: 1.05,
      size: [0.65, 1.3],
      shape: 1,
      flare: { size: 1.3, life: 0.1, color: PALETTE.OVERDRIVE.CORE }
  },

  // Phase Dash directional cyan neon streak burst (player identity)
  'DASH_STREAKS': {
      pattern: 'DIRECTIONAL',
      colors: [...PLAYER_FX, '#66FFFF'],
      count: [14, 22],
      speed: [16, 36],
      life: [0.18, 0.4],
      spread: 0.55,
      size: [0.85, 1.65],
      shape: 1
  },

  // Bullet impacts: tiny, short-lived chips (clearly not player bolts)
  'IMPACT_WHITE': { pattern: 'RADIAL', colors: ['#FFFFFF', '#FFF4E0'], count: [4, 7], speed: [6, 14], life: [0.08, 0.16], size: [0.4, 0.7], shape: 3 },
  'IMPACT_RED':   { pattern: 'RADIAL', colors: [...COLOR_SETS.KAMIKAZE], count: [10, 16], speed: [10, 22], life: [0.18, 0.36], size: [0.6, 1.1], shape: 1, ring: { radius: 1.4, life: 0.2, thickness: 0.14, color: '#FF3B30' } },
  // Clash (key name kept for the fast-bus FX code): an enemy bullet popped by player fire / a shot
  // absorbed by a shield - white spark pop with a few pale-pink shell flecks (never yellow)
  'CLASH_YELLOW': { pattern: 'RADIAL', colors: [PALETTE.MONO.WHITE, '#FFB8E6', PALETTE.MONO.WHITE, PALETTE.BULLET.RIM], count: [10, 14], speed: [8, 20], life: [0.14, 0.28], size: [0.55, 1.0], shape: 1, ring: { radius: 1.25, life: 0.2, thickness: 0.16, color: PALETTE.MONO.WHITE } },
  // Destructible boss orb (BOSS_ORB) shot down: hollow-ring shards fly apart + a crisp pop ring
  'ORB_POP': {
      pattern: 'RADIAL',
      colors: COLOR_SETS.ORB_POP,
      count: [12, 16],
      speed: [9, 22],
      life: [0.16, 0.32],
      size: [0.55, 1.05],
      shape: 1,
      embers: [3, 5],
      ring: { radius: 1.5, life: 0.22, thickness: 0.18, style: 0, color: PALETTE.BULLET.RIM }
  },

  // Boss armour hit: hot sparks spraying off the rim towards the shooter + tiny flash ring
  'BOSS_HIT_SPARKS': {
      pattern: 'DIRECTIONAL',
      colors: ['#FFFFFF', '#FFA36B', '#FF5A1F', '#FF2B1F'],
      count: [12, 18],
      speed: [14, 32],
      life: [0.16, 0.36],
      spread: 1.7,
      size: [0.6, 1.1],
      shape: 1,
      embers: [4, 7],
      // molten (not white): sustained fire must never wash the obsidian hull pale
      ring: { radius: 1.5, life: 0.2, thickness: 0.16, style: 0, color: '#FF5A1F' }
  },

  // Driller grinding sparks: short, deep indigo, few (never the blue-white streak fans that
  // mimicked the player's cyan-white bolts)
  'DRILL_SPARKS':  {
      pattern: 'DIRECTIONAL',
      colors: [PALETTE.ENEMY.DRILLER, '#3A4FD8', '#5A6BFF'],
      count: [2, 4],
      speed: [5, 9],
      life: [0.06, 0.12],
      spread: 0.9,
      size: [0.4, 0.6],
      shape: 1
  },

  'HUNTER_RECOIL': { pattern: 'DIRECTIONAL', colors: [...COLOR_SETS.ORANGE], count: [10, 16], speed: [12, 24], life: [0.25, 0.5], spread: 0.6, size: [0.7, 1.2], shape: 1 },

  'ENGINE_FLARE': {
    pattern: 'DIRECTIONAL',
    colors: [PALETTE.ORANGE.BRIGHT, '#FFC49A'],
    count: [4, 7],
    speed: [16, 28],
    life: [0.1, 0.22],
    spread: 0.12,
    size: [0.65, 1.1],
    shape: 1
  },

  'REBOOT_HEAL': { pattern: 'RADIAL', colors: [PALETTE.PURPLE.PRIMARY, '#D461FF', '#E0B0FF', PALETTE.MONO.WHITE], count: [40, 56], speed: [8, 30], life: [0.45, 0.95], size: [0.8, 1.4], shape: 1 },

  'DASH_BURST': {
      pattern: 'RADIAL',
      colors: [...PLAYER_FX, PALETTE.MONO.WHITE],
      count: [24, 36],
      speed: [12, 30],
      life: [0.2, 0.42],
      size: [0.75, 1.5],
      shape: 1,
      ring: { radius: 2.4, life: 0.3, thickness: 0.1, style: 0, color: '#00F0FF' }
  },

  'EMP_SHATTER': {
      pattern: 'RADIAL',
      colors: ['#FFFFFF', '#B9C8FF', '#6F8DFF', '#E8FFFF'],
      count: [44, 60],
      speed: [16, 36],
      life: [0.3, 0.62],
      size: [0.95, 1.85],
      shape: 1
  },

  // PURGE BLAST: 80-110 particles, Offset 1.2 (Spitter Distance)
  'PURGE_BLAST': {
      pattern: 'RADIAL',
      colors: PRISMATIC_COLORS,
      count: [80, 110],
      speed: [14, 52],
      life: [0.38, 0.78],
      size: [0.9, 2.4],
      shape: 1,
      offsetRadius: 1.2
  }
};
