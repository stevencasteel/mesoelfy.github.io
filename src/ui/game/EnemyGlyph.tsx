import { EnemyTypes, EnemyType } from '@/engine/config/Identifiers';
import { ENEMIES } from '@/engine/config/defs/Enemies';

const PATHS: Partial<Record<EnemyType, string>> = {
  [EnemyTypes.DRILLER]: 'M24 4 42 42 24 34 6 42Z M24 4V34',
  [EnemyTypes.KAMIKAZE]: 'M24 4 42 14V34L24 44 6 34V14Z M24 4 6 34H42Z M6 14 24 44 42 14Z',
  [EnemyTypes.HUNTER]: 'M24 3 32 26 44 40 24 32 4 40 16 26Z',
  [EnemyTypes.LEECH]: 'M24 6A18 18 0 1 1 23.9 6Z M24 16A8 8 0 1 1 23.9 16Z M24 0V6 M24 42V48 M0 24H6 M42 24H48',
  [EnemyTypes.SPLICER]: 'M24 0 32 34 24 48 16 34Z M4 20 16 30 M44 20 32 30',
  [EnemyTypes.BOSS_OVERLORD]: 'M24 2 44 16 38 40H10L4 16Z M24 12 34 24 24 36 14 24Z M0 24H14 M34 24H48',
};

/** Line drawing of an enemy in its role colour, for the wave card that introduces it. */
export const EnemyGlyph = ({ type, size = 44 }: { type: EnemyType; size?: number }) => (
  <svg className="glyph" viewBox="-2 -2 52 52" width={size} height={size} aria-hidden="true" style={{ color: ENEMIES[type].visual.color }}>
    <path d={PATHS[type] ?? PATHS[EnemyTypes.DRILLER]} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinejoin="round" />
  </svg>
);
