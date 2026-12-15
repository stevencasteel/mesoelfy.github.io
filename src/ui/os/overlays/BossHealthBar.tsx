'use client';

import React, { memo, useEffect, useRef } from 'react';
import { GameStream } from '@/engine/state/GameStream';
import { floorPct } from '@/ui/config/HudColors';

/**
 * Single source of truth for how the boss is named / phased in the HUD.
 * The ScenarioBanner (docked stage band) renders this meter centred beside the boss name whenever
 * a boss is alive, so the banner label and the boss HP readout can never disagree.
 */
export const BOSS_NAME = 'OVERLORD_CORE';

export const BOSS_PHASE_LABELS: Record<number, string> = {
  1: 'PHASE I // KERNEL_AWAKENING',
  2: 'PHASE II // OVERLOAD_PROTOCOL',
  3: 'PHASE III // SYSTEM_MELTDOWN',
};

export const getBossPhaseLabel = (phase: number): string =>
  BOSS_PHASE_LABELS[Math.max(1, Math.min(3, Math.round(phase || 1)))] ?? BOSS_PHASE_LABELS[1];

/** Boss phase accents ride the stage ladder's hot end: crimson -> red -> white-hot red (no gold). */
export const getBossPhaseColor = (phase: number): string =>
  phase >= 3 ? '#FF5A4D' : phase === 2 ? '#FF3B30' : '#E0263E';

/** True while a boss is alive according to the engine stream. */
export const isBossAlive = (hp: number, maxHp: number, phase: number): boolean =>
  maxHp > 0 && hp > 0 && phase > 0;

const BAR_GRADIENTS: Record<number, string> = {
  1: 'linear-gradient(90deg, #6E0718 0%, #C8102E 60%, #FF6B7A 100%)',
  2: 'linear-gradient(90deg, #8A0A16 0%, #FF3B30 62%, #FFB3AD 100%)',
  3: 'linear-gradient(90deg, #C8102E 0%, #FF3B30 55%, #FFFFFF 100%)',
};

interface BossHealthBarProps {
  phase: number;
}

/**
 * Compact boss HP meter. Values are written straight to the DOM from the GameStream
 * subscription (no React re-render, no lerp) so the readout always equals the engine value.
 */
export const BossHealthBar: React.FC<BossHealthBarProps> = memo(({ phase }) => {
  const fillRef = useRef<HTMLDivElement>(null);
  const hpTextRef = useRef<HTMLSpanElement>(null);
  const maxTextRef = useRef<HTMLSpanElement>(null);
  const pctTextRef = useRef<HTMLSpanElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let hp = GameStream.get('BOSS_HP');
    let maxHp = GameStream.get('BOSS_MAX_HP');

    const paint = () => {
      const pct = maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0;
      // Readouts floor (a 105/360 boss reads 29%, never 30%); HP keeps ceil so a live boss never reads 0
      const shownPct = floorPct(hp, maxHp);
      if (fillRef.current) fillRef.current.style.width = `${pct}%`;
      if (hpTextRef.current) hpTextRef.current.textContent = String(Math.ceil(Math.max(0, hp)));
      if (maxTextRef.current) maxTextRef.current.textContent = String(Math.ceil(Math.max(0, maxHp)));
      if (pctTextRef.current) pctTextRef.current.textContent = `${shownPct}%`;
      if (rootRef.current) {
        rootRef.current.setAttribute('aria-label', `${BOSS_NAME} health ${Math.ceil(hp)} of ${Math.ceil(maxHp)}`);
        rootRef.current.setAttribute('aria-valuenow', String(shownPct));
      }
    };

    const u1 = GameStream.subscribe('BOSS_HP', (v) => {
      hp = v;
      paint();
    });
    const u2 = GameStream.subscribe('BOSS_MAX_HP', (v) => {
      maxHp = v;
      paint();
    });
    paint();
    return () => {
      u1();
      u2();
    };
  }, []);

  const activePhase = Math.max(1, Math.min(3, Math.round(phase || 1)));
  const isPhase3 = activePhase === 3;

  return (
    <div
      ref={rootRef}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={100}
      className="flex items-center gap-2 min-w-0 font-tech tabular-nums"
      data-testid="boss-health-bar"
    >
      <div
        className="relative h-[11px] w-[140px] lg:w-[190px] xl:w-[240px] shrink bg-black border overflow-hidden"
        style={{
          borderColor: isPhase3 ? 'rgba(255,231,228,0.85)' : 'rgba(255,59,48,0.6)',
          boxShadow: isPhase3 ? '0 0 12px rgba(255,59,48,0.6)' : '0 0 8px rgba(255,59,48,0.35)',
        }}
      >
        <div
          ref={fillRef}
          className="relative h-full transition-[width] duration-100 ease-out"
          style={{
            width: '100%',
            background: BAR_GRADIENTS[activePhase],
            boxShadow: '0 0 12px rgba(255, 59, 48, 0.8)',
          }}
        >
          <div className="absolute inset-x-0 top-0 h-[40%] bg-gradient-to-b from-white/35 to-transparent" />
        </div>
        {/* Segment grid */}
        <div
          className="absolute inset-0 pointer-events-none opacity-40"
          style={{
            backgroundImage:
              'repeating-linear-gradient(90deg, transparent 0px, transparent 14px, rgba(0,0,0,0.9) 14px, rgba(0,0,0,0.9) 16px)',
          }}
        />
        {/* Phase threshold notches (phase II at 66%, phase III at 33%) */}
        <div className="absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)]" style={{ left: '33.33%' }} />
        <div className="absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)]" style={{ left: '66.66%' }} />
      </div>

      <span className="flex items-baseline gap-1 px-1.5 py-[1px] bg-black border border-critical-red/60 text-[12px] font-bold leading-none whitespace-nowrap shrink-0">
        <span ref={hpTextRef} className="text-[#FF6A5E]">0</span>
        <span className="text-white/45">/</span>
        <span ref={maxTextRef} className="text-white/85">0</span>
        <span className="text-[10px] text-white/70 ml-0.5">HP</span>
      </span>
      <span ref={pctTextRef} className="hidden xl:inline text-[11px] font-bold text-white/85 w-9 text-right shrink-0">
        0%
      </span>
    </div>
  );
});

BossHealthBar.displayName = 'BossHealthBar';
