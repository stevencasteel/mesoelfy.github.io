import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';
import { GameStream } from '@/engine/state/GameStream';

export type ScenarioId =
  | 'MEM_LEAK_SWARM'
  | 'FIREWALL_LOCKDOWN'
  | 'ROOTKIT_SIEGE'
  | 'KERNEL_PANIC'
  | 'BOSS_OVERLORD';

export type SpawnFormation =
  | 'opposing_corners'
  | 'perimeter'
  | 'pincer'
  | 'phalanx'
  | 'flank'
  | 'crossfire'
  | 'surge'
  | 'panel_raid'
  | 'boss_throne';

export interface ScenarioModifiers {
  xpMult: number;
  repairMult: number;
  empRadiusMult: number;
  scoreMult: number;
  overdriveMult: number;
}

export interface ScenarioSpawnEvent {
  at: number;
  type: EnemyType;
  count: number;
  interval: number;
  formation: SpawnFormation;
  /** Warning-ring time before materializing (clamped to >= MIN_SPAWN_TELEGRAPH_SECONDS). */
  telegraphDuration?: number;
  fixedPos?: { readonly x: number; readonly y: number };
  scaleWithSector?: boolean;
}

export interface ScenarioStage {
  id: ScenarioId;
  index: number;
  label: string;
  modifierLabel: string;
  accentColor: string;
  duration: number | null;
  isBossStage: boolean;
  modifiers: ScenarioModifiers;
  events: readonly ScenarioSpawnEvent[];
}

export interface SectorScaling {
  enemyHpMult: number;
  spawnCountMult: number;
  enemySpeedMult: number;
}

export const MAX_ACTIVE_ENEMIES = 65;
export const STAGE_BREATHER_SECONDS = 3.5;
export const VICTORY_BREATHER_SECONDS = 4.5;
/**
 * Every enemy entrance is announced by a warning ring at its exact spawn point for at least
 * MIN_SPAWN_TELEGRAPH_SECONDS before it materializes (scenario waves, trickles, breach spawns and
 * the Overlord's escorts alike). Stills taken at any moment of a stage therefore routinely show
 * the next arrivals as pending warnings.
 */
export const MIN_SPAWN_TELEGRAPH_SECONDS = 0.7;
export const SPAWN_TELEGRAPH_SECONDS = 0.8;
export const BOSS_TELEGRAPH_SECONDS = 0.85;
export const CAP_DEFER_SECONDS = 0.5;
/**
 * Overlord throne. Low enough that the 1x citadel silhouette (spire tips ~6 world units out) clears
 * the ~80px header band with margin; BossOverlordLogic lowers its hover further as the phase-3
 * shell swells (see ArenaSafeArea), and never parks it over the player's lower-arena start area.
 */
export const BOSS_SPAWN_POS = { x: 0, y: 2.0 } as const;

/** Stage accent ladder (grid tint + stage banner): green -> cobalt -> indigo -> red -> boss crimson. */
export const STAGE_ACCENTS: Readonly<Record<ScenarioId, string>> = {
  MEM_LEAK_SWARM: '#78F654',
  FIREWALL_LOCKDOWN: '#3D8BFF',
  ROOTKIT_SIEGE: '#5B5BFF',
  KERNEL_PANIC: '#FF3B30',
  BOSS_OVERLORD: '#C8102E',
};

/**
 * Warning-ring colour for every arrival (scenario waves, breaches, Overlord escorts and the
 * Overlord's own portal). Telegraph grammar: white outline + red fill sweep - the renderer draws
 * the white keyline, the ring colour is the red fill. Never the stage accent.
 */
export const SPAWN_WARNING_COLOR = '#FF3B30';

export const DEFAULT_SCENARIO_MODIFIERS: Readonly<ScenarioModifiers> = {
  xpMult: 1.0,
  repairMult: 1.0,
  empRadiusMult: 1.0,
  scoreMult: 1.0,
  overdriveMult: 1.0,
};

type TrickleEntry = { type: EnemyType; formation: SpawnFormation };

/**
 * Steady trickle: one telegraphed arrival every `every` seconds over [from, to), cycling through
 * `entries`. With `every` shorter than the spawn telegraph there is always a warning on screen
 * between the set-piece waves (no "one burst, then silence").
 */
const trickle = (
  from: number,
  to: number,
  every: number,
  entries: readonly TrickleEntry[]
): ScenarioSpawnEvent[] => {
  const out: ScenarioSpawnEvent[] = [];
  let k = 0;
  for (let t = from; t < to - 1e-6; t += every) {
    const e = entries[k % entries.length];
    out.push({ at: Math.round(t * 100) / 100, type: e.type, count: 1, interval: 0, formation: e.formation });
    k++;
  }
  return out;
};

/** The stage director walks events with a cursor, so timelines must be sorted by `at`. */
const timeline = (...groups: ScenarioSpawnEvent[][]): readonly ScenarioSpawnEvent[] =>
  groups.flat().sort((a, b) => a.at - b.at);

const ev = (
  at: number,
  type: EnemyType,
  count: number,
  interval: number,
  formation: SpawnFormation
): ScenarioSpawnEvent => ({ at, type, count, interval, formation });

const { DRILLER, KAMIKAZE, HUNTER, MITOSIS, AEGIS, SPLICER, LEECH } = EnemyTypes;

export const SECTOR_SCENARIOS: readonly ScenarioStage[] = [
  {
    id: 'MEM_LEAK_SWARM',
    index: 0,
    label: 'BREACH 01 // MEMORY_LEAK_SWARM',
    modifierLabel: '+25% XP GAIN',
    // Stage accents (grid + banner) escalate green -> cobalt -> indigo -> red -> boss crimson.
    // Never yellow / amber / gold (yellow is the mitosis body, amber is hijack, green-white is
    // overclock) and never pink / magenta (enemy bullets).
    accentColor: STAGE_ACCENTS.MEM_LEAK_SWARM,
    duration: 28,
    isBossStage: false,
    modifiers: {
      xpMult: 1.25,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    // Opening: drillers stream in corner by corner (one warning every 0.2s), a leech raids a panel
    events: timeline(
      [
        ev(0.0, DRILLER, 10, 0.12, 'opposing_corners'),
        ev(0.1, MITOSIS, 2, 0.45, 'flank'),
        ev(0.3, LEECH, 1, 0, 'panel_raid'),
        ev(0.6, KAMIKAZE, 3, 0.35, 'pincer'),
        ev(1.2, DRILLER, 2, 0.2, 'opposing_corners'),
        ev(1.9, MITOSIS, 1, 0, 'flank'),
        ev(2.4, KAMIKAZE, 3, 0.3, 'surge'),
        ev(3.3, DRILLER, 4, 0.25, 'opposing_corners'),
        ev(4.2, MITOSIS, 2, 0.35, 'pincer'),
        ev(5.5, DRILLER, 8, 0.22, 'opposing_corners'),
        ev(8.5, MITOSIS, 3, 0.45, 'opposing_corners'),
        ev(11.5, LEECH, 2, 0.35, 'panel_raid'),
        ev(14.5, KAMIKAZE, 5, 0.22, 'pincer'),
        ev(18.0, MITOSIS, 4, 0.4, 'flank'),
        ev(21.5, DRILLER, 8, 0.2, 'perimeter'),
      ],
      trickle(5.0, 27.0, 1.1, [
        { type: KAMIKAZE, formation: 'perimeter' },
        { type: DRILLER, formation: 'opposing_corners' },
        { type: DRILLER, formation: 'perimeter' },
      ])
    ),
  },
  {
    id: 'FIREWALL_LOCKDOWN',
    index: 1,
    label: 'BREACH 02 // FIREWALL_LOCKDOWN',
    modifierLabel: '+40% REPAIR SPEED',
    accentColor: STAGE_ACCENTS.FIREWALL_LOCKDOWN,
    duration: 30,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.4,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    // Escalation over stage 1: a ranged firing line (splicers + hunter volleys) opens at once and a
    // denser rush keeps arriving, so the screen holds more hostiles AND more hostile fire.
    events: timeline(
      [
        ev(0.0, SPLICER, 3, 0.3, 'flank'),
        ev(0.1, HUNTER, 4, 0.2, 'perimeter'),
        ev(0.2, DRILLER, 6, 0.12, 'opposing_corners'),
        ev(0.3, KAMIKAZE, 6, 0.15, 'pincer'),
        ev(0.6, LEECH, 1, 0, 'panel_raid'),
        ev(1.6, HUNTER, 2, 0.3, 'flank'),
        ev(2.2, KAMIKAZE, 4, 0.2, 'surge'),
        ev(2.8, MITOSIS, 2, 0.3, 'flank'),
        ev(3.4, HUNTER, 3, 0.3, 'crossfire'),
        ev(4.1, KAMIKAZE, 4, 0.15, 'pincer'),
        ev(5.2, SPLICER, 1, 0, 'pincer'),
        ev(6.5, SPLICER, 3, 0.3, 'crossfire'),
        ev(10.5, HUNTER, 4, 0.35, 'flank'),
        ev(14.5, KAMIKAZE, 8, 0.2, 'pincer'),
        ev(19.0, SPLICER, 3, 0.3, 'crossfire'),
        ev(23.0, HUNTER, 5, 0.28, 'perimeter'),
      ],
      trickle(5.0, 29.0, 0.9, [
        { type: KAMIKAZE, formation: 'perimeter' },
        { type: HUNTER, formation: 'perimeter' },
        { type: DRILLER, formation: 'opposing_corners' },
      ])
    ),
  },
  {
    id: 'ROOTKIT_SIEGE',
    index: 2,
    label: 'BREACH 03 // ROOTKIT_SIEGE',
    modifierLabel: '+35% EMP RADIUS',
    accentColor: STAGE_ACCENTS.ROOTKIT_SIEGE,
    duration: 30,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.35,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    // One shield bearer per wave (Round 2: stacked aegis bubbles + link chains read as blobs)
    events: timeline(
      [
        ev(0.0, AEGIS, 1, 0, 'phalanx'),
        ev(0.0, LEECH, 2, 0.3, 'panel_raid'),
        ev(0.1, DRILLER, 8, 0.1, 'phalanx'),
        ev(0.3, MITOSIS, 3, 0.2, 'flank'),
        ev(0.9, KAMIKAZE, 3, 0.25, 'pincer'),
        ev(2.0, HUNTER, 2, 0.3, 'flank'),
        ev(3.2, KAMIKAZE, 4, 0.2, 'surge'),
        ev(7.0, AEGIS, 1, 0, 'phalanx'),
        ev(7.2, DRILLER, 6, 0.16, 'phalanx'),
        ev(11.5, LEECH, 2, 0.25, 'panel_raid'),
        ev(15.0, MITOSIS, 4, 0.35, 'flank'),
        ev(19.5, AEGIS, 1, 0, 'phalanx'),
        ev(19.8, DRILLER, 8, 0.15, 'phalanx'),
        ev(23.5, LEECH, 2, 0.3, 'panel_raid'),
      ],
      trickle(4.5, 29.0, 0.85, [
        { type: DRILLER, formation: 'perimeter' },
        { type: KAMIKAZE, formation: 'perimeter' },
        { type: MITOSIS, formation: 'flank' },
      ])
    ),
  },
  {
    id: 'KERNEL_PANIC',
    index: 3,
    label: 'BREACH 04 // KERNEL_PANIC',
    modifierLabel: '2.0x SCORE // +50% OVERDRIVE',
    accentColor: STAGE_ACCENTS.KERNEL_PANIC,
    duration: 26,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 2.0,
      overdriveMult: 1.5,
    },
    events: timeline(
      [
        ev(0.0, SPLICER, 3, 0.2, 'crossfire'),
        ev(0.05, AEGIS, 1, 0, 'phalanx'),
        ev(0.1, DRILLER, 8, 0.1, 'surge'),
        ev(0.2, MITOSIS, 3, 0.15, 'flank'),
        ev(0.25, LEECH, 2, 0.15, 'panel_raid'),
        ev(0.35, KAMIKAZE, 4, 0.12, 'pincer'),
        ev(2.2, KAMIKAZE, 5, 0.14, 'surge'),
        ev(3.4, HUNTER, 4, 0.3, 'perimeter'),
        ev(5.2, SPLICER, 2, 0.25, 'pincer'),
        ev(6.6, HUNTER, 2, 0.3, 'crossfire'),
        ev(7.0, KAMIKAZE, 3, 0.3, 'pincer'),
        ev(7.8, DRILLER, 4, 0.15, 'opposing_corners'),
        ev(9.0, KAMIKAZE, 6, 0.2, 'pincer'),
        ev(12.0, SPLICER, 3, 0.2, 'crossfire'),
        ev(14.5, AEGIS, 1, 0, 'phalanx'),
        ev(14.7, DRILLER, 6, 0.15, 'phalanx'),
        ev(18.0, MITOSIS, 3, 0.35, 'opposing_corners'),
        ev(20.5, LEECH, 2, 0.25, 'panel_raid'),
      ],
      trickle(3.9, 25.5, 0.75, [
        { type: KAMIKAZE, formation: 'perimeter' },
        { type: DRILLER, formation: 'perimeter' },
        { type: HUNTER, formation: 'perimeter' },
        { type: KAMIKAZE, formation: 'flank' },
      ])
    ),
  },
  {
    id: 'BOSS_OVERLORD',
    index: 4,
    label: '⚠ KERNEL BREACH // OVERLORD_CORE',
    modifierLabel: 'SECTOR CLIMAX',
    accentColor: STAGE_ACCENTS.BOSS_OVERLORD,
    duration: null,
    isBossStage: true,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    // The Overlord summons its own escorts (telegraphed through the stage director)
    events: timeline([
      {
        at: 0.0,
        type: EnemyTypes.BOSS_OVERLORD,
        count: 1,
        interval: 0,
        formation: 'boss_throne',
        telegraphDuration: BOSS_TELEGRAPH_SECONDS,
        fixedPos: BOSS_SPAWN_POS,
        scaleWithSector: false,
      },
      {
        at: 0.5,
        type: EnemyTypes.SPLICER,
        count: 2,
        interval: 0.25,
        formation: 'crossfire',
        scaleWithSector: false,
      },
    ]),
  },
];

export const SECTOR_MODIFIERS: readonly ScenarioModifiers[] = SECTOR_SCENARIOS.map(
  (stage) => stage.modifiers
);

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

export function getActiveScenarioModifiers(scenarioIndex?: number): ScenarioModifiers {
  const idx = scenarioIndex ?? GameStream.get('SCENARIO_INDEX');
  return SECTOR_MODIFIERS[idx] ?? DEFAULT_SCENARIO_MODIFIERS;
}

export function getSectorScaling(sector: number): SectorScaling {
  const s = Math.max(1, Math.floor(sector));
  return {
    enemyHpMult: 1 + 0.25 * (s - 1),
    spawnCountMult: 1 + 0.3 * (s - 1),
    enemySpeedMult: Math.min(1.45, 1 + 0.08 * (s - 1)),
  };
}
