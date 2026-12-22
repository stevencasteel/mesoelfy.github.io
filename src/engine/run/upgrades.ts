import { runModifiers } from './runModifiers';

export type UpgradeId =
  | 'SPLIT'
  | 'RAPID'
  | 'HEAVY'
  | 'SEEKER'
  | 'WINGMAN'
  | 'SIGHT'
  | 'FIREWALL'
  | 'PATCH'
  | 'HULL'
  | 'PHASE'
  | 'SURGE'
  | 'RESTORE';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  blurb: string;
  kind: 'weapon' | 'defense' | 'ship';
  /** How many times it can be taken in one run. */
  max: number;
}

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  SPLIT: { id: 'SPLIT', name: 'Split Shot', blurb: 'Fire one more stream of bolts.', kind: 'weapon', max: 3 },
  RAPID: { id: 'RAPID', name: 'Overclock', blurb: 'Fire 25% faster.', kind: 'weapon', max: 3 },
  HEAVY: { id: 'HEAVY', name: 'Heavy Rounds', blurb: 'Bigger bolts that hit harder.', kind: 'weapon', max: 3 },
  SEEKER: { id: 'SEEKER', name: 'Seeker Missiles', blurb: 'Launch a homing missile as you fire.', kind: 'weapon', max: 3 },
  WINGMAN: { id: 'WINGMAN', name: 'Wingman', blurb: 'A drone orbits you and shoots.', kind: 'weapon', max: 2 },
  SIGHT: { id: 'SIGHT', name: 'Long Sight', blurb: 'Target enemies 30% farther away.', kind: 'ship', max: 2 },
  FIREWALL: { id: 'FIREWALL', name: 'Firewall', blurb: 'Windows take 30% less damage.', kind: 'defense', max: 2 },
  PATCH: { id: 'PATCH', name: 'Patch Tool', blurb: 'Repair windows 60% faster.', kind: 'defense', max: 2 },
  HULL: { id: 'HULL', name: 'Hardened Hull', blurb: '+6 max hull, fully healed.', kind: 'ship', max: 2 },
  PHASE: { id: 'PHASE', name: 'Phase Drive', blurb: 'Dash recharges 35% faster.', kind: 'ship', max: 2 },
  SURGE: { id: 'SURGE', name: 'Surge Capacitor', blurb: 'Overdrive charges 50% faster.', kind: 'ship', max: 2 },
  RESTORE: { id: 'RESTORE', name: 'System Restore', blurb: 'Fully repair every window now.', kind: 'defense', max: 9 },
};

export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

/** Applies the modifier half of an upgrade. Store- and engine-side effects live in RunSystem. */
export const applyUpgradeModifiers = (id: UpgradeId): void => {
  switch (id) {
    case 'SPLIT': runModifiers.extraStreams += 1; break;
    case 'RAPID': runModifiers.fireRateMult *= 1.25; break;
    case 'SIGHT': runModifiers.rangeMult *= 1.3; break;
    case 'FIREWALL': runModifiers.panelDamageMult *= 0.7; break;
    case 'PATCH': runModifiers.repairMult *= 1.6; break;
    case 'HULL': runModifiers.bonusHull += 6; break;
    case 'PHASE': runModifiers.dashCooldownMult *= 0.65; break;
    case 'SURGE': runModifiers.overdriveGainMult *= 1.5; break;
    default: break;
  }
};

/**
 * Three distinct cards: at least one weapon, and System Restore only when the OS is actually hurt
 * (then it is always offered, because it is the lifeline).
 */
export const rollDraft = (
  taken: Readonly<Partial<Record<UpgradeId, number>>>,
  integrity: number,
  random: () => number = Math.random
): UpgradeId[] => {
  const available = UPGRADE_IDS.filter((id) => id !== 'RESTORE' && (taken[id] ?? 0) < UPGRADES[id].max);
  const pickFrom = (pool: UpgradeId[]): UpgradeId => pool[Math.floor(random() * pool.length) % pool.length];
  const out: UpgradeId[] = [];
  const weapons = available.filter((id) => UPGRADES[id].kind === 'weapon');
  if (weapons.length) out.push(pickFrom(weapons));
  if (integrity < 60) out.push('RESTORE');
  while (out.length < 3) {
    const rest = available.filter((id) => !out.includes(id));
    if (!rest.length) break;
    out.push(pickFrom(rest));
  }
  return out;
};
