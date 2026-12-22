import { PALETTE } from '@/engine/config/Palette';

/** Hull status bands, shared by the ring and the crystal inside it. Cyan because the hull is you, not the OS. */
export const HP_STABLE_MIN = 0.75;
export const HP_DAMAGED_MIN = 0.4;

export const VITALS_COLORS = {
  STABLE: '#00F0FF',
  DAMAGED: '#EAE747',
  CRITICAL: '#FF003C',
  /** Reboot progress while the ship is down: purple, like every other repair. */
  REBOOT: PALETTE.MEND,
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
