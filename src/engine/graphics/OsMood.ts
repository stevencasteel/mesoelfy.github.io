/**
 * The OS wears one colour at a time: green while it is healthy, yellow when it is hurting, red when
 * it is about to fail. Logo, HUD, windows, floor and rain all read it from here (or from the CSS
 * variable --os, which follows the same thresholds), so system health is visible at a glance without
 * looking at a number.
 */
export type OsMood = 'safe' | 'warn' | 'critical';

export const MOOD_HEX: Readonly<Record<OsMood, string>> = {
  safe: '#78F654',
  warn: '#EAE747',
  critical: '#FF003C',
};

export const osMood = (integrity: number): OsMood =>
  integrity < 30 ? 'critical' : integrity < 60 ? 'warn' : 'safe';
