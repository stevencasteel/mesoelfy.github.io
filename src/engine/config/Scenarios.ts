import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';

/**
 * THE CAMPAIGN. One run is six waves, about four minutes. A wave ends when everything it sends has
 * arrived and been destroyed; the player then picks an upgrade. Each wave introduces one new idea:
 *
 *   1 drillers eat windows      4 leeches hijack a window
 *   2 kamikazes hunt you        5 splicer lasers + splitting mitosis
 *   3 hunters shoot you         6 the Overlord
 */
export type ScenarioId =
  | 'INTRUSION'
  | 'PROBE'
  | 'CROSSFIRE'
  | 'HIJACK'
  | 'MELTDOWN'
  | 'BOSS_OVERLORD';

export type SpawnFormation =
  /** A random point in the open arena, away from the player. */
  | 'rift'
  /** Along the top of the arena. */
  | 'top'
  /** Along the arena's left / right edges, alternating. */
  | 'flank'
  | 'boss_throne';

export interface ScenarioModifiers {
  xpMult: number;
  repairMult: number;
  empRadiusMult: number;
  scoreMult: number;
  overdriveMult: number;
}

export interface ScenarioSpawnEvent {
  /** Seconds after the wave's intro. */
  at: number;
  type: EnemyType;
  count: number;
  /** Seconds between members of this group. */
  interval: number;
  formation: SpawnFormation;
  telegraphDuration?: number;
  fixedPos?: { readonly x: number; readonly y: number };
}

export interface ScenarioStage {
  id: ScenarioId;
  index: number;
  /** Banner title. */
  label: string;
  /** One plain sentence: what is new in this wave. */
  tip: string;
  accentColor: string;
  isBossStage: boolean;
  events: readonly ScenarioSpawnEvent[];
}

export interface SectorScaling {
  enemyHpMult: number;
  spawnCountMult: number;
  enemySpeedMult: number;
}

export const MAX_ACTIVE_ENEMIES = 40;
export const MIN_SPAWN_TELEGRAPH_SECONDS = 0.7;
export const SPAWN_TELEGRAPH_SECONDS = 0.9;
export const BOSS_TELEGRAPH_SECONDS = 1.6;
export const CAP_DEFER_SECONDS = 0.5;
export const BOSS_SPAWN_POS = { x: 0, y: 2.0 } as const;
export const SPAWN_WARNING_COLOR = '#FF3B30';

export const DEFAULT_SCENARIO_MODIFIERS: Readonly<ScenarioModifiers> = {
  xpMult: 1.0,
  repairMult: 1.0,
  empRadiusMult: 1.0,
  scoreMult: 1.0,
  overdriveMult: 1.0,
};

/** Floor tint per wave: calm green that cools, then heats to crimson for the boss. */
export const STAGE_ACCENTS: Readonly<Record<ScenarioId, string>> = {
  INTRUSION: '#78F654',
  PROBE: '#4FE0B0',
  CROSSFIRE: '#3D8BFF',
  HIJACK: '#5B5BFF',
  MELTDOWN: '#C43A7A',
  BOSS_OVERLORD: '#C8102E',
};

const { DRILLER, KAMIKAZE, HUNTER, MITOSIS, SPLICER, LEECH, BOSS_OVERLORD } = EnemyTypes;

const ev = (
  at: number,
  type: EnemyType,
  count: number,
  formation: SpawnFormation = 'rift',
  interval = 0.25
): ScenarioSpawnEvent => ({ at, type, count, interval, formation });

const wave = (
  index: number,
  id: ScenarioId,
  label: string,
  tip: string,
  events: ScenarioSpawnEvent[]
): ScenarioStage => ({
  id,
  index,
  label,
  tip,
  accentColor: STAGE_ACCENTS[id],
  isBossStage: id === 'BOSS_OVERLORD',
  events: events.sort((a, b) => a.at - b.at),
});

export const SECTOR_SCENARIOS: readonly ScenarioStage[] = [
  wave(0, 'INTRUSION', 'INTRUSION', 'Drillers are after your windows. Fly close and they die.', [
    ev(0, DRILLER, 4, 'top'),
    ev(4, DRILLER, 5, 'flank'),
    ev(9, DRILLER, 6, 'rift'),
    ev(14, DRILLER, 8, 'top', 0.2),
  ]),
  wave(1, 'PROBE', 'PROBE', 'Red kamikazes chase you. SPACE to dash through trouble.', [
    ev(0, KAMIKAZE, 3, 'flank'),
    ev(1, DRILLER, 6, 'top'),
    ev(7, KAMIKAZE, 4, 'rift', 0.4),
    ev(8, DRILLER, 7, 'flank'),
    ev(14, DRILLER, 8, 'rift', 0.2),
    ev(16, KAMIKAZE, 5, 'flank', 0.4),
    ev(20, DRILLER, 6, 'top'),
  ]),
  wave(2, 'CROSSFIRE', 'CROSSFIRE', 'Orange hunters aim before they shoot. Move when they lock.', [
    ev(0, HUNTER, 3, 'flank'),
    ev(1, DRILLER, 7, 'top'),
    ev(7, HUNTER, 2, 'rift', 0.6),
    ev(8, DRILLER, 8, 'flank', 0.2),
    ev(13, KAMIKAZE, 5, 'rift', 0.3),
    ev(17, HUNTER, 3, 'flank'),
    ev(18, DRILLER, 8, 'top', 0.2),
    ev(22, DRILLER, 6, 'rift'),
  ]),
  wave(3, 'HIJACK', 'HIJACK', 'Leeches lock a window. Kill the leech to take it back.', [
    ev(0, LEECH, 2, 'rift', 0.8),
    ev(1, DRILLER, 8, 'flank'),
    ev(7, KAMIKAZE, 6, 'rift', 0.4),
    ev(10, LEECH, 2, 'top', 1.0),
    ev(12, DRILLER, 10, 'rift', 0.2),
    ev(17, HUNTER, 4, 'flank', 0.5),
    ev(20, DRILLER, 9, 'top', 0.2),
    ev(24, KAMIKAZE, 5, 'flank', 0.3),
    ev(25, LEECH, 1, 'rift'),
  ]),
  wave(4, 'MELTDOWN', 'MELTDOWN', 'Lasers show their line before they fire. Get off it.', [
    ev(0, SPLICER, 2, 'flank', 1.0),
    ev(1, MITOSIS, 3, 'rift', 0.6),
    ev(5, DRILLER, 9, 'top', 0.2),
    ev(10, SPLICER, 2, 'flank', 1.2),
    ev(11, KAMIKAZE, 6, 'rift', 0.3),
    ev(16, MITOSIS, 4, 'top', 0.5),
    ev(18, LEECH, 2, 'rift', 0.8),
    ev(21, DRILLER, 10, 'flank', 0.2),
    ev(22, HUNTER, 4, 'rift', 0.5),
    ev(27, DRILLER, 8, 'rift', 0.2),
    ev(28, KAMIKAZE, 5, 'flank', 0.3),
  ]),
  wave(5, 'BOSS_OVERLORD', 'OVERLORD', 'Break its core. Your windows are restored.', [
    { at: 0, type: BOSS_OVERLORD, count: 1, interval: 0, formation: 'boss_throne', telegraphDuration: BOSS_TELEGRAPH_SECONDS, fixedPos: BOSS_SPAWN_POS },
  ]),
];

export function getScenarioByIndex(index: number): ScenarioStage {
  const clamped = Math.max(0, Math.min(SECTOR_SCENARIOS.length - 1, Math.floor(index)));
  return SECTOR_SCENARIOS[clamped];
}

export function getScenarioById(id: string): ScenarioStage | undefined {
  const normalized = id.trim().toUpperCase();
  const byId = SECTOR_SCENARIOS.find((s) => s.id === normalized);
  if (byId) return byId;

  const asIndex = Number(normalized);
  if (Number.isInteger(asIndex) && asIndex >= 0 && asIndex < SECTOR_SCENARIOS.length) {
    return SECTOR_SCENARIOS[asIndex];
  }
  return undefined;
}

/** Waves carry no score/XP modifiers; kept as a seam for systems that read it. */
export function getActiveScenarioModifiers(): ScenarioModifiers {
  return DEFAULT_SCENARIO_MODIFIERS;
}
