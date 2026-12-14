'use client';

import React, { useEffect, useState } from 'react';
import { GameStream } from '@/engine/state/GameStream';

const PHASE_LABELS: Record<number, string> = {
  1: 'PHASE I // KERNEL_AWAKENING',
  2: 'PHASE II // OVERLOAD_PROTOCOL',
  3: 'PHASE III // SYSTEM_MELTDOWN',
};

export const BossHealthBar: React.FC = () => {
  const [hp, setHp] = useState(() => GameStream.get('BOSS_HP'));
  const [maxHp, setMaxHp] = useState(() => GameStream.get('BOSS_MAX_HP'));
  const [phase, setPhase] = useState(() => GameStream.get('BOSS_PHASE'));
  const [sector, setSector] = useState(() => GameStream.get('SECTOR') || 1);

  useEffect(() => {
    const u1 = GameStream.subscribe('BOSS_HP', setHp);
    const u2 = GameStream.subscribe('BOSS_MAX_HP', setMaxHp);
    const u3 = GameStream.subscribe('BOSS_PHASE', setPhase);
    const u4 = GameStream.subscribe('SECTOR', setSector);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, []);

  if (maxHp <= 0 || hp <= 0) return null;

  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const activePhase = phase >= 1 && phase <= 3 ? phase : pct > 66 ? 1 : pct > 33 ? 2 : 3;
  const phaseLabel = PHASE_LABELS[activePhase] ?? PHASE_LABELS[1];

  const isPhase3 = activePhase === 3;
  const isPhase2 = activePhase === 2;

  const barGradient = isPhase3
    ? 'linear-gradient(90deg, #FF003C 0%, #FF3B00 55%, #FFD700 100%)'
    : isPhase2
      ? 'linear-gradient(90deg, #CC0033 0%, #FF5500 62%, #FFD700 100%)'
      : 'linear-gradient(90deg, #A3002B 0%, #FF003C 68%, #FFAD33 100%)';

  const accentBorder = isPhase3
    ? 'border-critical-red/90 shadow-[0_8px_28px_rgba(255,0,60,0.42),inset_0_1px_0_rgba(255,215,0,0.35)]'
    : isPhase2
      ? 'border-[#FF8A00]/80 shadow-[0_8px_24px_rgba(255,138,0,0.32),inset_0_1px_0_rgba(255,215,0,0.28)]'
      : 'border-critical-red/70 shadow-[0_8px_24px_rgba(255,0,60,0.28),inset_0_1px_0_rgba(255,0,60,0.35)]';

  const topHairline = isPhase3
    ? 'linear-gradient(90deg, transparent 0%, #FF003C 25%, #FFD700 50%, #FF003C 75%, transparent 100%)'
    : 'linear-gradient(90deg, transparent 0%, #FF003C 35%, #FFD700 65%, transparent 100%)';

  const sectorTag = `SEC-${String(Math.max(1, Math.round(sector))).padStart(2, '0')}`;

  return (
    <div
      className="fixed top-[48px] left-1/2 -translate-x-1/2 z-[80] pointer-events-none w-[min(600px,88vw)] select-none"
      role="status"
      aria-live="polite"
      aria-label={`Overlord boss health ${Math.ceil(hp)} of ${Math.ceil(maxHp)}`}
      data-testid="boss-health-bar"
    >
      <div
        className={`relative bg-[#07070B]/92 backdrop-blur-md border border-t-0 px-3.5 py-1.5 overflow-hidden ${accentBorder}`}
        style={{
          clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 8px 100%, 0 calc(100% - 8px))',
        }}
      >
        {/* Top Crimson-Gold Hairline */}
        <div
          className="absolute inset-x-0 top-0 h-[1.5px] pointer-events-none"
          style={{ background: topHairline }}
        />

        {/* Subtle Corner Tactical Notches */}
        <span className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#FFD700]/70 pointer-events-none" />
        <span className="absolute top-0 right-0 w-2 h-2 border-t border-r border-[#FFD700]/70 pointer-events-none" />

        {/* Compact Top Metadata + Live HP Row */}
        <div className="relative z-10 flex items-center justify-between gap-2 mb-1.5 font-mono text-[10px] leading-none tracking-wider uppercase">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full bg-critical-red shrink-0 motion-reduce:animate-none ${
                isPhase3 ? 'animate-ping' : 'animate-pulse'
              }`}
            />
            <span className="px-1.5 py-0.5 bg-critical-red/20 border border-critical-red/60 text-critical-red font-bold text-[9px] tracking-widest shrink-0">
              {sectorTag}
            </span>
            <span className="font-header font-black text-white text-[11px] tracking-[0.16em] whitespace-nowrap">
              OVERLORD_CORE
            </span>
            <span className="hidden sm:inline text-white/25">|</span>
            <span
              className={`hidden sm:inline font-tech font-bold text-[9px] tracking-widest truncate ${
                isPhase3
                  ? 'text-[#FFD700] animate-pulse motion-reduce:animate-none'
                  : isPhase2
                    ? 'text-[#FFB84D]'
                    : 'text-critical-red/95'
              }`}
            >
              {phaseLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
            <span className="hidden md:inline text-[9px] text-white/55 tracking-widest">
              {Math.round(pct)}%
            </span>
            <span className="px-1.5 py-0.5 bg-black/75 border border-critical-red/45 text-[10px] font-bold text-white tracking-wider">
              <span className="text-critical-red">{Math.ceil(hp)}</span>
              <span className="text-white/40 mx-0.5">/</span>
              <span className="text-[#FFD700]/90">{Math.ceil(maxHp)}</span>
              <span className="text-[8px] text-white/50 ml-1">HP</span>
            </span>
          </div>
        </div>

        {/* Glowing Segmented HP Bar */}
        <div className="relative h-3 w-full bg-black/95 border border-critical-red/45 overflow-hidden">
          {/* Active Fill */}
          <div
            className="h-full transition-[width] duration-100 ease-out relative"
            style={{
              width: `${pct}%`,
              background: barGradient,
              boxShadow: '0 0 14px rgba(255, 0, 60, 0.75), 0 0 6px rgba(255, 215, 0, 0.45)',
            }}
          >
            {/* Specular highlight */}
            <div className="absolute inset-x-0 top-0 h-[40%] bg-gradient-to-b from-white/30 to-transparent" />
          </div>

          {/* Fine tactical segment grid */}
          <div
            className="absolute inset-0 pointer-events-none opacity-35"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, transparent 0px, transparent 18px, rgba(0,0,0,0.85) 18px, rgba(0,0,0,0.85) 20px)',
            }}
          />

          {/* Phase threshold notches at 33% and 66% */}
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-[#FFD700] shadow-[0_0_6px_rgba(255,215,0,0.95)]"
            style={{ left: '33.33%' }}
          />
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-[#FFD700] shadow-[0_0_6px_rgba(255,215,0,0.95)]"
            style={{ left: '66.66%' }}
          />

          {/* Subtle scanline texture */}
          <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.28)_50%)] bg-[length:100%_4px]" />
        </div>
      </div>
    </div>
  );
};

BossHealthBar.displayName = 'BossHealthBar';

