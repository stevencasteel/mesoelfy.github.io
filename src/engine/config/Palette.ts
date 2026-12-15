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
  // Molten / ember family (boss core, slam lanes). Round 4: the hot core is white-hot orange,
  // never gold (yellow belongs to the mitosis body only).
  EMBER: {
    PRIMARY: '#FF2A00',
    CORE: '#FF7A2E',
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
    LIGHT: '#6E9BFF',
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
  // ROUND 2 COLOR GRAMMAR — enemy archetype body hues. NONE of these sit in the
  // pink / magenta / violet range (hue ~270-345 deg): that range belongs to enemy bullets only.
  ENEMY: {
    DRILLER: '#4F6BFF',   // electric blue-indigo
    KAMIKAZE: '#FF3B30',  // red
    HUNTER: '#FF8C00',    // orange
    MITOSIS: '#FFE81A',   // toxic yellow
    AEGIS: '#3D6BFF',     // cobalt
    LEECH: '#FF9F1A',     // hijack amber (the hijacker wears the hijack colour)
    SPLICER: '#00FF8C',   // spring green (lance silhouette, never a lime pickup ring)
    BOSS: '#FF2B1F',      // crimson shell tint (obsidian armour + molten core in the shader)
  },
  // ROUND 4 telegraph / warning language (enforced by the renderer, whatever colour logic passes):
  // WHITE outlines + RED translucent fill sweep. Never yellow, never brown chevron bands.
  WARNING: {
    DASH: '#FFFFFF',      // 'locking'  thin dashed white lane edges
    SOLID: '#FFFFFF',     // 'locked'   pulsing white / red outline
    FILL: '#FF3B30',      // red fill sweep (countdown) + spawn ring accent
    LETHAL: '#FF4A1F',    // 'firing'   red-orange falloff around a white-hot core
    CORE: '#FFFFFF',
  },
  // Stage accent ladder (grid / banner): green -> cobalt -> indigo -> red -> boss crimson
  STAGE: {
    S1: '#78F654',
    S2: '#3D8BFF',
    S3: '#5B5BFF',
    S4: '#FF3B30',
    BOSS: '#C8102E',
  },
  // Enemy bullets are the ONLY pink/magenta things on screen
  BULLET: {
    RIM: '#FF2D8A',
    RIM_HOT: '#FF3BD4',
  },
  // Hijack = amber/orange + hazard stripes (tethers render as amber diamond chains)
  HIJACK: { AMBER: '#FF9F1A', LEGACY: '#FFB000' },
  // Overclock = bright green-white (replaces gold everywhere on the canvas)
  OVERCLOCK: { GREEN_WHITE: '#C8FF9E', GOLD: '#C8FF9E' },
  // Overdrive = the player's own power: ice white-cyan (never gold)
  OVERDRIVE: { CORE: '#E8FFFF', GLOW: '#5CF6FF', DEEP: '#00B8FF' },
  DAMAGE: { RED: '#FF3B30' },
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
  // (legacy key) warm white-orange sparks: no yellow / gold on the canvas outside the mitosis body
  YELLOW: ['#FFC9A0', '#FF9A4D', '#FF7A1A', PALETTE.MONO.WHITE],
  ORANGE: [PALETTE.ORANGE.PRIMARY, PALETTE.ORANGE.BRIGHT, '#E65100', '#FFB27A'],
  RED:    [PALETTE.RED.CRITICAL, PALETTE.RED.LIGHT, PALETTE.RED.DIM],
  CYAN:   [PALETTE.CYAN.PRIMARY, PALETTE.CYAN.DIM, PALETTE.MONO.WHITE],
  COBALT: [PALETTE.COBALT.PRIMARY, PALETTE.COBALT.LIGHT, '#5C84FF', '#C9D5FF'],
  WHITE:  [PALETTE.MONO.WHITE],
  // Round 2 archetype VFX sets (no pink / magenta / violet)
  DRILLER: [PALETTE.ENEMY.DRILLER, '#7F95FF', '#2E46E0', '#C4CEFF'],
  KAMIKAZE: [PALETTE.ENEMY.KAMIKAZE, '#FF6A3D', '#C81E12', '#FFC2A8'],
  LEECH: [PALETTE.ENEMY.LEECH, '#FFB866', '#FF7A00', '#FFE2C4'],
  SPLICER: [PALETTE.ENEMY.SPLICER, '#7DFFD0', '#00C27A', '#E0FFF4'],
  BOSS: ['#FF2B1F', '#FF6A00', '#FF9A5C', '#FFE6DC', '#8A0A0A'],
  WARNING: [PALETTE.WARNING.DASH, PALETTE.WARNING.FILL, '#FFFFFF'],
  // Overclock / restore (beneficial) green-white
  OVERCLOCK: [PALETTE.OVERCLOCK.GREEN_WHITE, '#E8FFD6', PALETTE.PICKUP.PRIMARY, PALETTE.MONO.WHITE],
  // Popped destructible boss orb: pink shell fragments + white spark
  ORB_POP: [PALETTE.BULLET.RIM, PALETTE.BULLET.RIM_HOT, '#FFB8E6', PALETTE.MONO.WHITE]
};
