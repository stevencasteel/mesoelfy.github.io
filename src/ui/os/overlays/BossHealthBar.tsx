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
    ? 'linear-gradient(90deg, #FF003C 0%, #FF2A00 60%, #FFD700 100%)'
    : isPhase2
      ? 'linear-gradient(90deg, #CC0033 0%, #FF4D00 65%, #FFD700 100%)'
      : 'linear-gradient(90deg, #99002B 0%, #FF003C 70%, #FF6688 100%)';

  const accentBorder = isPhase3
    ? 'border-critical-red shadow-[0_0_28px_rgba(255,0,60,0.45)]'
    : isPhase2
      ? 'border-alert-yellow/70 shadow-[0_0_22px_rgba(255,140,0,0.3)]'
      : 'border-critical-red/60 shadow-[0_0_20px_rgba(255,0,60,0.28)]';

  return (
    <div
      className="fixed top-4 left-1/2 -translate-x-1/2 z-game-overlay pointer-events-none w-[min(640px,88vw)] select-none"
      role="status"
      aria-live="polite"
      aria-label={`Overlord boss health ${Math.ceil(hp)} of ${Math.ceil(maxHp)}`}
    >
      <div className={`bg-void-black/85 backdrop-blur-md border px-4 py-2.5 ${accentBorder}`}>
        {/* Top Metadata Bar */}
        <div className="flex items-center justify-between gap-3 mb-1.5 font-mono text-[10px] md:text-xs tracking-widest uppercase">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-block w-2 h-2 rounded-full bg-critical-red ${
                isPhase3 ? 'animate-ping' : 'animate-pulse'
              }`}
            />
            <span className="px-1.5 py-0.5 bg-critical-red/20 border border-critical-red/50 text-critical-red font-bold">
              SEC-{String(Math.max(1, Math.round(sector))).padStart(2, '0')}
            </span>
            <span className="font-header font-black text-white tracking-[0.18em] truncate">
              OVERLORD_CORE
            </span>
          </div>

          <span
            className={`font-tech font-bold truncate ${
              isPhase3 ? 'text-alert-yellow animate-pulse' : isPhase2 ? 'text-alert-yellow' : 'text-critical-red'
            }`}
          >
            {phaseLabel}
          </span>
        </div>

        {/* Segmented Health Bar */}
        <div className="relative h-3.5 w-full bg-black/90 border border-critical-red/40 overflow-hidden">
          {/* Active Fill */}
          <div
            className="h-full transition-[width] duration-100 ease-out relative"
            style={{
              width: `${pct}%`,
              background: barGradient,
              boxShadow: '0 0 14px rgba(255, 0, 60, 0.7)',
            }}
          >
            <div className="absolute inset-0 bg-[linear-gradient(90deg,transparent_0%,rgba(255,255,255,0.22)_50%,transparent_100%)] opacity-60" />
          </div>

          {/* Phase threshold notches at 33% and 66% */}
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-black/90 shadow-[0_0_4px_rgba(255,215,0,0.85)]"
            style={{ left: '33.33%' }}
          />
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-black/90 shadow-[0_0_4px_rgba(255,215,0,0.85)]"
            style={{ left: '66.66%' }}
          />

          {/* Subtle scanline texture */}
          <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.28)_50%)] bg-[length:100%_4px]" />
        </div>

        {/* Bottom Readout */}
        <div className="flex items-center justify-between mt-1 font-mono text-[10px] tracking-widest text-white/70">
          <span>INTEGRITY // {Math.round(pct)}%</span>
          <span className="text-critical-red font-bold">
            {Math.ceil(hp)} / {Math.ceil(maxHp)} HP
          </span>
        </div>
      </div>
    </div>
  );
};
