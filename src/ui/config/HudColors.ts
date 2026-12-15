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
 * HUD colour grammar (Round 2). Pink / magenta / violet is reserved for ENEMY BULLETS in the
 * arena, so no HUD chrome may use it.
 */
export const HUD_COLORS = {
  SECURE: '#78F654',
  DAMAGED: '#EAE747',
  /** Panel damage / critical / failure */
  CRITICAL: '#FF3B30',
  /** Hijack = amber everywhere (tethers, panel border, panel chip, drain labels) */
  HIJACK: '#FFB000',
  HIJACK_LIGHT: '#FFD27A',
  /** Overclock = gold */
  OVERCLOCK: '#FFD700',
  /** Player-driven repair / reboot (the player's cyan) */
  REPAIR: '#00F0FF',
  REPAIR_LIGHT: '#BFFBFF',
} as const;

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
 * Thermal escalation for the stage band: cool cyan -> yellow -> orange -> red. The boss stage
 * uses its phase colour (see BossHealthBar).
 */
const STAGE_ACCENTS: Record<string, string> = {
  MEM_LEAK_SWARM: '#00F0FF',
  FIREWALL_LOCKDOWN: '#FFD23F',
  ROOTKIT_SIEGE: '#FF8C00',
  KERNEL_PANIC: '#FF3B30',
  BOSS_OVERLORD: '#FFD700',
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

export const getStageAccent = (stageId: string, rawAccent?: string): string =>
  STAGE_ACCENTS[stageId] ?? sanitizeHudAccent(rawAccent || '#00F0FF', '#00F0FF');
