/**
 * Per-run modifiers granted by upgrade cards. A plain mutable object so hot paths can read it
 * without allocation; reset at the start of every run.
 */
const DEFAULTS = {
  /** Extra player bolt streams (Split Shot). */
  extraStreams: 0,
  fireRateMult: 1,
  rangeMult: 1,
  panelDamageMult: 1,
  repairMult: 1,
  dashCooldownMult: 1,
  overdriveGainMult: 1,
  bonusHull: 0,
};

export const runModifiers = { ...DEFAULTS };

export const resetRunModifiers = (): void => {
  Object.assign(runModifiers, DEFAULTS);
};
