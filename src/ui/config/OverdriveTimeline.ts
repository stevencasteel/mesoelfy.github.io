/**
 * OVERDRIVE presentation timeline (simulation seconds since activation).
 *
 * Mirrors PlayerAbilitySystem: while active, the OVERDRIVE stream == remaining / DURATION * 100,
 * so every HUD element derives elapsed time from that meter and stays in game time.
 */
export const OVERDRIVE_DURATION_S = 5.5;

/** Title slams in over the arena... */
export const OD_TITLE_SLAM_IN = 0.1;
/** ...holds centre-stage until here (~300ms)... */
export const OD_TITLE_HOLD_END = 0.3;
/** ...then shrinks and flies into the stage band countdown chip, landing here. */
export const OD_TITLE_LAND = 0.62;
/** Countdown chip "catch" flash after the title lands. */
export const OD_CHIP_CATCH_S = 0.75;

/** DOM hook: the single overdrive countdown readout (stage band chip) the title flies into. */
export const OD_TARGET_ATTR = 'data-overdrive-target';

export const overdriveElapsed = (meterPct: number): number => {
  const pct = meterPct < 0 ? 0 : meterPct > 100 ? 100 : meterPct || 0;
  return Math.max(0, OVERDRIVE_DURATION_S - (pct / 100) * OVERDRIVE_DURATION_S);
};

export const overdriveRemaining = (meterPct: number): number => {
  const pct = meterPct < 0 ? 0 : meterPct > 100 ? 100 : meterPct || 0;
  return (pct / 100) * OVERDRIVE_DURATION_S;
};
