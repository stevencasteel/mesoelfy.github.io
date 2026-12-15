export const PALETTE = {
  // Core Identity
  GREEN: {
    PRIMARY: '#78F654',
    DIM: '#1bb930',
    DARK: '#217e10',
    GLOW: '#C2FE9A',
    PURE: '#00FF41',
    TERMINAL: '#00FF00'
  },
  PURPLE: {
    PRIMARY: '#9E4EA5',
    LIGHT: '#BC86BA',
    DEEP: '#350E3A',
    DIM: '#822B8A',
    INDIGO: '#8B3DFF' // Brightened Electric Violet for crisp silhouette on #000
  },
  // Service Pink
  PINK: {
    PRIMARY: '#FFCCFF',
    DIM: '#C21CC2',
    DEEP: '#600B60'
  },
  MAGENTA: {
    PRIMARY: '#FF00AA',
    LIGHT: '#FF66CC',
    DIM: '#990066'
  },
  // Mitosis family. Shifted from lime to toxic yellow so it never reads as a (lime) pickup.
  CHARTREUSE: {
    PRIMARY: '#FFE81A',
    SHARD: '#FFF27A',
    DIM: '#7A6A00'
  },
  EMBER: {
    PRIMARY: '#FF2A00',
    CORE: '#FFD700',
    DIM: '#8F1600'
  },
  RED: {
    CRITICAL: '#FF003C',
    DIM: '#800010',
    LIGHT: '#FF4D6D'
  },
  YELLOW: {
    ALERT: '#eae747',
    SOFT: '#F7D277',
    GOLD: '#FFD700',
    DIM: '#5e4b00'
  },
  // New Hunter Identity
  ORANGE: {
    PRIMARY: '#CF7233', 
    BRIGHT: '#FF8C00'
  },
  // RESERVED: player identity (white-cyan core + halo). No enemy body, hostile beam or pickup.
  CYAN: {
    PRIMARY: '#00F0FF',
    DIM: '#008ba3',
    PURE: '#00FFFF',
    CORE: '#E8FFFF'
  },
  // Aegis bulwark identity (replaces enemy cyan)
  COBALT: {
    PRIMARY: '#3D6BFF',
    LIGHT: '#8FA8FF',
    DIM: '#1E3399'
  },
  // Hostile projectile language: hot white core + red / magenta rim
  HOSTILE: {
    RED: '#FF2D55',
    MAGENTA: '#FF3BD4'
  },
  // Friendly pickups / allied daemon: lime-green, never used by hostile shots
  PICKUP: {
    PRIMARY: '#9DFF3D',
    LIGHT: '#D9FFB0'
  },
  MONO: {
    BLACK: '#050505',
    WHITE: '#FFFFFF',
    GRAY: '#27282A'
  }
} as const;

// Collections for Procedural Generation (VFX)
// UPDATED: Purple set now uses lighter, "hotter" colors for better contrast on black
export const COLOR_SETS = {
  PURPLE: [
      PALETTE.PURPLE.PRIMARY, // Mid
      PALETTE.PURPLE.LIGHT,   // Light
      '#E0B0FF',              // Mauve (Very Light)
      '#D461FF',              // Electric Neon (Bright)
      '#F0D0FF'               // Near White (Hot)
  ],
  PINK:   [PALETTE.PINK.PRIMARY, PALETTE.PINK.DIM, '#FFB6FF', '#E0B0FF'],
  MAGENTA:[PALETTE.MAGENTA.PRIMARY, PALETTE.MAGENTA.LIGHT, '#FFFFFF'],
  CHARTREUSE: [PALETTE.CHARTREUSE.PRIMARY, PALETTE.CHARTREUSE.SHARD, '#FFFBD0'],
  EMBER:  [PALETTE.EMBER.PRIMARY, PALETTE.EMBER.CORE, '#FF7733'],
  YELLOW: [PALETTE.YELLOW.SOFT, '#FFE5A0', '#FFA500', PALETTE.MONO.WHITE],
  ORANGE: [PALETTE.ORANGE.PRIMARY, PALETTE.ORANGE.BRIGHT, '#E65100', PALETTE.YELLOW.SOFT],
  RED:    [PALETTE.RED.CRITICAL, PALETTE.RED.LIGHT, PALETTE.RED.DIM],
  CYAN:   [PALETTE.CYAN.PRIMARY, PALETTE.CYAN.DIM, PALETTE.MONO.WHITE],
  COBALT: [PALETTE.COBALT.PRIMARY, PALETTE.COBALT.LIGHT, '#5C84FF', '#C9D5FF'],
  WHITE:  [PALETTE.MONO.WHITE]
};
