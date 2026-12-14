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
  telegraph?: boolean;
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
export const SPAWN_TELEGRAPH_SECONDS = 0.75;
export const BOSS_TELEGRAPH_SECONDS = 2.0;
export const CAP_DEFER_SECONDS = 0.5;
export const BOSS_SPAWN_POS = { x: 0, y: 5.5 } as const;

export const DEFAULT_SCENARIO_MODIFIERS: Readonly<ScenarioModifiers> = {
  xpMult: 1.0,
  repairMult: 1.0,
  empRadiusMult: 1.0,
  scoreMult: 1.0,
  overdriveMult: 1.0,
};

export const SECTOR_SCENARIOS: readonly ScenarioStage[] = [
  {
    id: 'MEM_LEAK_SWARM',
    index: 0,
    label: 'BREACH 01 // MEMORY_LEAK_SWARM',
    modifierLabel: '+25% XP GAIN',
    accentColor: '#00F0FF',
    duration: 28,
    isBossStage: false,
    modifiers: {
      xpMult: 1.25,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    events: [
      {
        at: 0.4,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.45,
        formation: 'opposing_corners',
        telegraph: true,
      },
      {
        at: 4.5,
        type: EnemyTypes.MITOSIS,
        count: 2,
        interval: 0.9,
        formation: 'flank',
        telegraph: true,
      },
      {
        at: 8.5,
        type: EnemyTypes.LEECH,
        count: 1,
        interval: 0,
        formation: 'panel_raid',
        telegraph: true,
      },
      {
        at: 12.5,
        type: EnemyTypes.DRILLER,
        count: 8,
        interval: 0.38,
        formation: 'opposing_corners',
        telegraph: true,
      },
      {
        at: 17.5,
        type: EnemyTypes.MITOSIS,
        count: 3,
        interval: 0.85,
        formation: 'opposing_corners',
        telegraph: true,
      },
      {
        at: 22.0,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.35,
        formation: 'perimeter',
        telegraph: false,
      },
    ],
  },
  {
    id: 'FIREWALL_LOCKDOWN',
    index: 1,
    label: 'BREACH 02 // FIREWALL_LOCKDOWN',
    modifierLabel: '+40% REPAIR SPEED',
    accentColor: '#FF00AA',
    duration: 30,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.4,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    events: [
      {
        at: 0.6,
        type: EnemyTypes.SPLICER,
        count: 2,
        interval: 0.65,
        formation: 'crossfire',
        telegraph: true,
      },
      {
        at: 3.8,
        type: EnemyTypes.HUNTER,
        count: 3,
        interval: 0.7,
        formation: 'perimeter',
        telegraph: false,
      },
      {
        at: 8.0,
        type: EnemyTypes.KAMIKAZE,
        count: 6,
        interval: 0.35,
        formation: 'pincer',
        telegraph: true,
      },
      {
        at: 13.5,
        type: EnemyTypes.SPLICER,
        count: 2,
        interval: 0.55,
        formation: 'crossfire',
        telegraph: true,
      },
      {
        at: 17.0,
        type: EnemyTypes.HUNTER,
        count: 4,
        interval: 0.6,
        formation: 'flank',
        telegraph: true,
      },
      {
        at: 22.0,
        type: EnemyTypes.KAMIKAZE,
        count: 8,
        interval: 0.3,
        formation: 'pincer',
        telegraph: true,
      },
    ],
  },
  {
    id: 'ROOTKIT_SIEGE',
    index: 2,
    label: 'BREACH 03 // ROOTKIT_SIEGE',
    modifierLabel: '+35% EMP RADIUS',
    accentColor: '#00F0FF',
    duration: 30,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.35,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    events: [
      {
        at: 0.6,
        type: EnemyTypes.AEGIS,
        count: 2,
        interval: 1.1,
        formation: 'phalanx',
        telegraph: true,
      },
      {
        at: 0.9,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.35,
        formation: 'phalanx',
        telegraph: true,
      },
      {
        at: 6.0,
        type: EnemyTypes.LEECH,
        count: 1,
        interval: 0,
        formation: 'panel_raid',
        telegraph: true,
      },
      {
        at: 10.0,
        type: EnemyTypes.MITOSIS,
        count: 3,
        interval: 0.75,
        formation: 'flank',
        telegraph: true,
      },
      {
        at: 14.8,
        type: EnemyTypes.AEGIS,
        count: 2,
        interval: 1.0,
        formation: 'phalanx',
        telegraph: true,
      },
      {
        at: 15.1,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.3,
        formation: 'phalanx',
        telegraph: true,
      },
      {
        at: 19.2,
        type: EnemyTypes.LEECH,
        count: 1,
        interval: 0,
        formation: 'panel_raid',
        telegraph: true,
      },
      {
        at: 22.8,
        type: EnemyTypes.MITOSIS,
        count: 4,
        interval: 0.65,
        formation: 'flank',
        telegraph: true,
      },
    ],
  },
  {
    id: 'KERNEL_PANIC',
    index: 3,
    label: 'BREACH 04 // KERNEL_PANIC',
    modifierLabel: '2.0x SCORE // +50% OVERDRIVE',
    accentColor: '#FF003C',
    duration: 26,
    isBossStage: false,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 2.0,
      overdriveMult: 1.5,
    },
    events: [
      {
        at: 0.4,
        type: EnemyTypes.SPLICER,
        count: 2,
        interval: 0.35,
        formation: 'crossfire',
        telegraph: true,
      },
      {
        at: 2.2,
        type: EnemyTypes.AEGIS,
        count: 2,
        interval: 0.9,
        formation: 'phalanx',
        telegraph: true,
      },
      {
        at: 2.5,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.3,
        formation: 'surge',
        telegraph: false,
      },
      {
        at: 6.2,
        type: EnemyTypes.HUNTER,
        count: 3,
        interval: 0.55,
        formation: 'perimeter',
        telegraph: false,
      },
      {
        at: 7.4,
        type: EnemyTypes.KAMIKAZE,
        count: 6,
        interval: 0.28,
        formation: 'pincer',
        telegraph: true,
      },
      {
        at: 11.2,
        type: EnemyTypes.MITOSIS,
        count: 3,
        interval: 0.65,
        formation: 'opposing_corners',
        telegraph: true,
      },
      {
        at: 12.2,
        type: EnemyTypes.LEECH,
        count: 1,
        interval: 0,
        formation: 'panel_raid',
        telegraph: true,
      },
      {
        at: 15.4,
        type: EnemyTypes.SPLICER,
        count: 2,
        interval: 0.35,
        formation: 'crossfire',
        telegraph: true,
      },
      {
        at: 17.8,
        type: EnemyTypes.DRILLER,
        count: 6,
        interval: 0.25,
        formation: 'opposing_corners',
        telegraph: true,
      },
      {
        at: 19.4,
        type: EnemyTypes.KAMIKAZE,
        count: 6,
        interval: 0.25,
        formation: 'pincer',
        telegraph: true,
      },
      {
        at: 21.0,
        type: EnemyTypes.HUNTER,
        count: 3,
        interval: 0.5,
        formation: 'flank',
        telegraph: true,
      },
      {
        at: 21.6,
        type: EnemyTypes.AEGIS,
        count: 1,
        interval: 0,
        formation: 'phalanx',
        telegraph: true,
      },
    ],
  },
  {
    id: 'BOSS_OVERLORD',
    index: 4,
    label: '⚠ KERNEL BREACH // DAEMON_OVERLORD',
    modifierLabel: 'SECTOR CLIMAX',
    accentColor: '#FFD700',
    duration: null,
    isBossStage: true,
    modifiers: {
      xpMult: 1.0,
      repairMult: 1.0,
      empRadiusMult: 1.0,
      scoreMult: 1.0,
      overdriveMult: 1.0,
    },
    events: [
      {
        at: 0.0,
        type: EnemyTypes.BOSS_OVERLORD,
        count: 1,
        interval: 0,
        formation: 'boss_throne',
        telegraph: true,
        telegraphDuration: BOSS_TELEGRAPH_SECONDS,
        fixedPos: BOSS_SPAWN_POS,
        scaleWithSector: false,
      },
    ],
  },
] as const;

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
