import { PALETTE } from '@/engine/config/Palette';

/**
 * PLAYER_HP status bands (shared by the ring, the readout and the core crystal):
 * >= 75% STABLE (green) · 40–75% DAMAGED (yellow) · < 40% CRITICAL (red). Never pink/magenta —
 * that hue family is reserved for enemy bullets.
 */
export const HP_STABLE_MIN = 0.75;
export const HP_DAMAGED_MIN = 0.4;

export const VITALS_COLORS = {
  STABLE: PALETTE.GREEN.PRIMARY,
  DAMAGED: PALETTE.YELLOW.ALERT,
  CRITICAL: '#FF3B30',
  /** XP ring: neutral silver so it never competes with the HP status colour. */
  XP: '#C9D6E3',
  XP_TEXT: '#E3ECF5',
} as const;

export type HpBand = 'STABLE' | 'DAMAGED' | 'CRITICAL';

export const hpBand = (ratio: number): HpBand => {
  if (ratio >= HP_STABLE_MIN) return 'STABLE';
  if (ratio >= HP_DAMAGED_MIN) return 'DAMAGED';
  return 'CRITICAL';
};
