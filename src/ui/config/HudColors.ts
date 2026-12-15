import { PanelId } from '@/engine/config/PanelConfig';

/** Panel titles exactly as their headers print them (logs / tickers must use the same words). */
export const PANEL_TITLES: Record<PanelId, string> = {
  [PanelId.IDENTITY]: 'IDENTITY_CORE',
  [PanelId.SOCIAL]: 'SOCIAL_UPLINK',
  [PanelId.FEED]: 'LATEST_LOGS',
  [PanelId.ART]: 'ART_DB',
  [PanelId.VIDEO]: 'HOLO_COMM',
};

export const getPanelTitle = (id: string): string =>
  PANEL_TITLES[id as PanelId] ?? String(id || 'SECTOR').toUpperCase();

/**
 * HUD colour grammar (Round 4). One meaning per hue:
 *   GREEN family      = beneficial (secure, restore) -- OVERCLOCK is a bright green-white + ⚡ + sweep
 *   ORANGE #FF9F1A    = hijack, always paired with diagonal hazard stripes
 *   RED               = damage / critical / failure (damaged = lighter coral, critical = full red pulse)
 *   WHITE + CYAN      = the player's own power (overdrive, repair / reboot)
 * Yellow belongs to the mitosis enemy body only (no yellow / gold UI), and pink / magenta / violet
 * is reserved for ENEMY BULLETS in the arena, so no HUD chrome may use either.
 */
export const HUD_COLORS = {
  SECURE: '#78F654',
  /** Panel damaged (35-70%): a lighter coral of the damage red, never yellow */
  DAMAGED: '#FF7F6E',
  /** Panel damage / critical / failure */
  CRITICAL: '#FF3B30',
  /** Hijack = orange + hazard stripes everywhere (tethers, panel border, panel chip, drain labels) */
  HIJACK: '#FF9F1A',
  HIJACK_LIGHT: '#FFC37A',
  /** Overclock = bright green-white with a ⚡ glyph and an animated sweep */
  OVERCLOCK: '#C8FF9E',
  OVERCLOCK_DEEP: '#8CFF4F',
  /** Overdrive = the player's own white-cyan */
  OVERDRIVE: '#EFFFFF',
  OVERDRIVE_ACCENT: '#00F0FF',
  /** Player-driven repair / reboot (the player's cyan) */
  REPAIR: '#00F0FF',
  REPAIR_LIGHT: '#BFFBFF',
} as const;

/** rgba() helper for the HUD hex tokens. */
export const hudRgba = (hex: string, alpha: number): string => {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return `rgba(255,255,255,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};

/** Black or white, whichever reads better on a solid HUD accent fill. */
export const readableOn = (hex: string): string => {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return '#000000';
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // Contrast vs black = (L + 0.05) / 0.05, vs white = 1.05 / (L + 0.05)
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#000000' : '#FFFFFF';
};

/** Diagonal hijack hazard stripes (orange / black), used on every hijacked surface. */
export const HAZARD_STRIPES = (alpha = 0.9, band = 6): string =>
  `repeating-linear-gradient(-45deg, ${hudRgba(HUD_COLORS.HIJACK, alpha)} 0px, ${hudRgba(HUD_COLORS.HIJACK, alpha)} ${band}px, rgba(14,8,0,${Math.min(0.95, alpha + 0.05)}) ${band}px, rgba(14,8,0,${Math.min(0.95, alpha + 0.05)}) ${band * 2}px)`;

/** Panel status thresholds (percent of max health). */
export const PANEL_SECURE_PCT = 70;
export const PANEL_CRITICAL_PCT = 35;

export type PanelHealthTier = 'secure' | 'damaged' | 'critical';

/** Percent readouts always floor (a 29.2% boss never reads 30%). */
export const floorPct = (value: number, max: number): number => {
  if (!(max > 0)) return 0;
  const pct = (value / max) * 100;
  return Math.max(0, Math.min(100, Math.floor(pct + 1e-9)));
};

export const getPanelHealthTier = (health: number, maxHealth: number): PanelHealthTier => {
  const pct = floorPct(health, maxHealth);
  if (pct >= PANEL_SECURE_PCT) return 'secure';
  if (pct >= PANEL_CRITICAL_PCT) return 'damaged';
  return 'critical';
};

/**
 * Stage accent ladder for the band / strip (matches the arena grid): green -> cobalt -> indigo ->
 * red -> boss crimson. Never yellow / amber / gold.
 */
export const STAGE_ACCENTS: Record<string, string> = {
  MEM_LEAK_SWARM: '#78F654',
  FIREWALL_LOCKDOWN: '#3D8BFF',
  ROOTKIT_SIEGE: '#5B5BFF',
  KERNEL_PANIC: '#FF3B30',
  BOSS_OVERLORD: '#C8102E',
};

const hexToHue = (hex: string): number | null => {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.08) return null; // greyscale
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
};

/** Never let a pink / magenta / violet accent leak into the HUD. */
export const sanitizeHudAccent = (hex: string, fallback: string = HUD_COLORS.CRITICAL): string => {
  const hue = hexToHue(hex);
  if (hue !== null && hue >= 265 && hue <= 350) return fallback;
  return hex;
};

/** Yellow / amber / gold hues (35-65 deg) are not stage colours either. */
const sanitizeStageAccent = (hex: string): string => {
  const hue = hexToHue(hex);
  if (hue !== null && hue >= 30 && hue <= 65) return HUD_COLORS.CRITICAL;
  return sanitizeHudAccent(hex, STAGE_ACCENTS.MEM_LEAK_SWARM);
};

export const getStageAccent = (stageId: string, rawAccent?: string): string =>
  STAGE_ACCENTS[stageId] ?? sanitizeStageAccent(rawAccent || STAGE_ACCENTS.MEM_LEAK_SWARM);
