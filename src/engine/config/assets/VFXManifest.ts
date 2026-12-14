import { COLOR_SETS, PALETTE } from '../Palette';

export type VFXPattern = 'RADIAL' | 'DIRECTIONAL';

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
  offsetRadius?: number; // NEW: Spawn distance from center
}

const createExplosion = (
    colors: string[], 
    isDirectional: boolean,
    counts: [number, number],
    speeds: [number, number]
): VFXRecipe => {
  const hotColors = [...colors, PALETTE.MONO.WHITE];
  if (isDirectional) {
    return {
      pattern: 'DIRECTIONAL',
      colors: hotColors,
      count: counts,
      speed: speeds,
      life: [0.46, 0.88],
      spread: 1.85,
      size: [0.85, 1.75],
      shape: 1,
      omniChance: 0.28
    };
  }
  return {
    pattern: 'RADIAL',
    colors: hotColors,
    count: counts,
    speed: speeds,
    life: [0.42, 0.82],
    size: [0.85, 1.7],
    shape: 1
  };
};

const PRISMATIC_COLORS = [
    '#FF0000', '#FF4000', '#FF8000', '#FFBF00', // Red -> Orange
    '#FFFF00', '#BFFF00', '#80FF00', '#40FF00', // Yellow -> Green
    '#00FF00', '#00FF40', '#00FF80', '#00FFBF', // Green -> Cyan
    '#00FFFF', '#00BFFF', '#0080FF', '#0040FF', // Cyan -> Blue
    '#0000FF', '#4000FF', '#8000FF', '#BF00FF', // Blue -> Purple
    '#FF00FF', '#FF00BF', '#FF0080', '#FF0040', // Magenta -> Red
    '#FFFFFF' // Sparkle
];

export const VFX_MANIFEST: Record<string, VFXRecipe> = {
  // Driller (Electric Violet + White-Hot Sparks)
  'EXPLOSION_PURPLE':     createExplosion(COLOR_SETS.PURPLE, false, [32, 44], [12, 28]),
  'EXPLOSION_PURPLE_DIR': createExplosion(COLOR_SETS.PURPLE, true,  [32, 44], [12, 28]),
  
  // Hunter (Scorching Amber-Orange Sparks)
  'EXPLOSION_YELLOW':     createExplosion(COLOR_SETS.ORANGE, false, [36, 48], [14, 32]),
  'EXPLOSION_YELLOW_DIR': createExplosion(COLOR_SETS.ORANGE, true,  [36, 48], [14, 32]),
  
  // Kamikaze / Leech / Boss
  'EXPLOSION_RED':        createExplosion(COLOR_SETS.RED, false, [40, 55], [16, 36]),
  'EXPLOSION_RED_DIR':    createExplosion(COLOR_SETS.RED, true,  [40, 55], [16, 36]),

  // Gauntlet Elites & Bosses
  'EXPLOSION_CYAN':       createExplosion(COLOR_SETS.CYAN, false, [40, 55], [15, 34]),
  'EXPLOSION_MAGENTA':    createExplosion(COLOR_SETS.MAGENTA, false, [38, 52], [15, 34]),
  'EXPLOSION_CHARTREUSE': createExplosion(COLOR_SETS.CHARTREUSE, false, [34, 48], [13, 30]),

  // White-hot central flash core paired with kill explosions
  'FLASH_CORE': {
      pattern: 'RADIAL',
      colors: [PALETTE.MONO.WHITE, '#E6FFFF'],
      count: [6, 10],
      speed: [3, 10],
      life: [0.12, 0.24],
      size: [1.1, 2.0],
      shape: 0
  },

  // Muzzle Flashes (Player Spitter / Overdrive)
  'MUZZLE_FLASH': {
      pattern: 'DIRECTIONAL',
      colors: [PALETTE.MONO.WHITE, '#9EFF66', '#00FFAA'],
      count: [5, 8],
      speed: [14, 28],
      life: [0.06, 0.14],
      spread: 0.9,
      size: [0.55, 1.1],
      shape: 1
  },
  'MUZZLE_FLASH_OVERDRIVE': {
      pattern: 'DIRECTIONAL',
      colors: [PALETTE.MONO.WHITE, '#00FFFF', '#FFD700'],
      count: [7, 11],
      speed: [18, 34],
      life: [0.08, 0.17],
      spread: 1.05,
      size: [0.65, 1.3],
      shape: 1
  },

  // Phase Dash directional cyan neon streak burst
  'DASH_STREAKS': {
      pattern: 'DIRECTIONAL',
      colors: [PALETTE.MONO.WHITE, '#00F0FF', '#66FFFF', '#00C8FF'],
      count: [14, 22],
      speed: [16, 36],
      life: [0.18, 0.4],
      spread: 0.55,
      size: [0.85, 1.65],
      shape: 1
  },

  // Custom / Unique FX
  'IMPACT_WHITE': { pattern: 'RADIAL', colors: COLOR_SETS.WHITE, count: [6, 10], speed: [8, 18], life: [0.12, 0.24], size: [0.65, 1.15], shape: 1 },
  'IMPACT_RED':   { pattern: 'RADIAL', colors: [...COLOR_SETS.RED, PALETTE.MONO.WHITE], count: [10, 16], speed: [10, 22], life: [0.2, 0.4], size: [0.75, 1.35], shape: 1 },
  'CLASH_YELLOW': { pattern: 'RADIAL', colors: [...COLOR_SETS.ORANGE, PALETTE.MONO.WHITE], count: [10, 16], speed: [10, 24], life: [0.18, 0.36], size: [0.75, 1.3], shape: 1 },
  
  'DRILL_SPARKS':  { 
      pattern: 'DIRECTIONAL', 
      colors: [...COLOR_SETS.PURPLE, PALETTE.MONO.WHITE], 
      count: [5, 9], 
      speed: [12, 18], 
      life: [0.12, 0.24], 
      spread: 0.75, 
      size: [0.6, 0.95],
      shape: 1 
  },
  
  'HUNTER_RECOIL': { pattern: 'DIRECTIONAL', colors: [...COLOR_SETS.ORANGE, PALETTE.MONO.WHITE], count: [10, 16], speed: [12, 24], life: [0.25, 0.5], spread: 0.6, size: [0.7, 1.2], shape: 1 },
  
  'ENGINE_FLARE': { 
    pattern: 'DIRECTIONAL', 
    colors: [PALETTE.ORANGE.BRIGHT, PALETTE.MONO.WHITE], 
    count: [4, 7], 
    speed: [16, 28], 
    life: [0.1, 0.22], 
    spread: 0.12,
    size: [0.65, 1.1],
    shape: 1
  },
  
  'REBOOT_HEAL': { pattern: 'RADIAL', colors: [...COLOR_SETS.PINK, PALETTE.MONO.WHITE], count: [14, 22], speed: [5, 14], life: [0.4, 0.85], size: [0.8, 1.4], shape: 1 },

  'DASH_BURST': {
      pattern: 'RADIAL',
      colors: [...COLOR_SETS.CYAN, PALETTE.MONO.WHITE],
      count: [24, 36],
      speed: [12, 30],
      life: [0.2, 0.42],
      size: [0.75, 1.5],
      shape: 1
  },

  'EMP_SHATTER': {
      pattern: 'RADIAL',
      colors: [...COLOR_SETS.CYAN, PALETTE.MONO.WHITE],
      count: [44, 60],
      speed: [16, 36],
      life: [0.3, 0.62],
      size: [0.95, 1.85],
      shape: 1
  },
  
  // UPDATED PURGE BLAST: 80-110 particles, Offset 1.2 (Spitter Distance)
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
