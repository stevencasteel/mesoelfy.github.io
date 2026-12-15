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

/**
 * PLAYER_HP as displayed everywhere (IDENTITY_CORE readout + ring + crystal, header HULL chip):
 * floored to one decimal, never rounded up, so the number always matches the lit segments
 * (engine 18.5 -> "18.5", 19.99 -> "19.9"). A pilot that is still alive never reads 0.
 */
export const displayHp = (hp: number): number => {
  if (!(hp > 0)) return 0;
  return Math.max(0.1, Math.floor(hp * 10 + 1e-6) / 10);
};

/** Text form of {@link displayHp}: "18.5", "20". */
export const formatHp = (hp: number): string => {
  const v = displayHp(hp);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

/** Lit fraction of the HP ring, from the displayed value so ring and number agree. */
export const litHpRatio = (hp: number, maxHp: number): number => {
  if (!(maxHp > 0)) return 0;
  return Math.max(0, Math.min(1, displayHp(hp) / maxHp));
};

export const hpBand = (ratio: number): HpBand => {
  if (ratio >= HP_STABLE_MIN) return 'STABLE';
  if (ratio >= HP_DAMAGED_MIN) return 'DAMAGED';
  return 'CRITICAL';
};
