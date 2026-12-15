'use client';

import React, { useEffect, useState } from 'react';
import { GameStream } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';

type DangerLevel = 0 | 1 | 2;

const toDangerLevel = (integrity: number): DangerLevel => {
  if (integrity <= 0) return 0; // game over has its own presentation
  if (integrity < 25) return 2;
  if (integrity < 50) return 1;
  return 0;
};

/**
 * Global danger state. While OS integrity < 50% the whole arena gets a pulsing red alarm
 * vignette; below 25% it pulses faster/stronger with a hard red frame. Sits above the panels
 * but below the entity canvas (z-60) so enemies and bullets stay fully readable.
 */
export const DangerOverlay: React.FC = () => {
  const isZenMode = useGameStore((s) => s.isZenMode);
  const [level, setLevel] = useState<DangerLevel>(() => toDangerLevel(GameStream.get('SYSTEM_INTEGRITY')));

  useEffect(() => {
    return GameStream.subscribe('SYSTEM_INTEGRITY', (v) => {
      const next = toDangerLevel(v);
      setLevel((prev) => (prev === next ? prev : next));
    });
  }, []);

  if (isZenMode || level === 0) return null;

  const severe = level === 2;

  return (
    <div
      className="fixed inset-0 z-[55] pointer-events-none select-none"
      aria-hidden="true"
      data-testid="danger-overlay"
      data-level={level}
    >
      {/* Pulsing red alarm vignette */}
      <div
        className={severe ? 'absolute inset-0 meso-danger-pulse-fast' : 'absolute inset-0 meso-danger-pulse'}
        style={{
          background: severe
            ? 'radial-gradient(ellipse 72% 68% at 50% 52%, transparent 42%, rgba(255,59,48,0.16) 66%, rgba(255,59,48,0.42) 88%, rgba(120,16,8,0.62) 100%)'
            : 'radial-gradient(ellipse 78% 74% at 50% 52%, transparent 52%, rgba(255,59,48,0.1) 74%, rgba(255,59,48,0.3) 92%, rgba(110,14,8,0.45) 100%)',
          boxShadow: severe
            ? 'inset 0 0 120px rgba(255,59,48,0.55), inset 0 0 6px rgba(255,59,48,0.95)'
            : 'inset 0 0 90px rgba(255,59,48,0.35)',
        }}
      />
      {/* Hard alarm frame + corner warnings when severe */}
      {severe && (
        <div
          className="absolute inset-[3px] border-2 border-critical-red/80 meso-alarm-flicker-fast"
          style={{ boxShadow: '0 0 18px rgba(255,59,48,0.7), inset 0 0 18px rgba(255,59,48,0.45)' }}
        />
      )}
      {/* Subtle horizontal alarm scan */}
      <div
        className="absolute inset-x-0 h-[18vh] meso-scanline-roll"
        style={{
          top: 0,
          background: `linear-gradient(180deg, transparent, rgba(255,59,48,${severe ? 0.12 : 0.07}), transparent)`,
        }}
      />
    </div>
  );
};

DangerOverlay.displayName = 'DangerOverlay';
