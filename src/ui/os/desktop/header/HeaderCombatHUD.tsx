'use client';

import { useEffect, useLayoutEffect, useRef, useState, useCallback, memo } from 'react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { Zap, Wind, Flame } from 'lucide-react';
import { GameStream } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { HullChip } from './HullChip';

interface HeaderCombatHUDProps {
  isZenMode?: boolean;
  borderColor?: string;
  slowTransition?: string;
}

const OVERDRIVE_DURATION = 5.5;

const getComboStyle = (combo: number) => {
  if (combo >= 10) {
    return {
      container: 'border-[#FF00AA]/80 bg-[#FF00AA]/15 text-[#FF66CC] shadow-[0_0_12px_rgba(255,0,170,0.45)]',
      accent: 'text-[#FF00AA]',
    };
  }
  if (combo >= 6) {
    return {
      container: 'border-[#FFD700]/75 bg-[#FFD700]/15 text-[#FFE566] shadow-[0_0_10px_rgba(255,215,0,0.35)]',
      accent: 'text-[#FFD700]',
    };
  }
  if (combo >= 3) {
    return {
      container: 'border-service-cyan/65 bg-service-cyan/10 text-service-cyan shadow-[0_0_8px_rgba(0,240,255,0.28)]',
      accent: 'text-service-cyan',
    };
  }
  return {
    container: 'border-primary-green/35 bg-primary-green/10 text-primary-green-light',
    accent: 'text-primary-green',
  };
};

export const HeaderCombatHUD = memo(({ isZenMode = false, borderColor = 'border-white/10', slowTransition = '' }: HeaderCombatHUDProps) => {
  const [combo, setCombo] = useState<number>(() => Math.max(1, Math.floor(GameStream.get('COMBO') || 1)));
  const [overdrivePct, setOverdrivePct] = useState<number>(() => Math.max(0, Math.min(100, Math.floor(GameStream.get('OVERDRIVE') || 0))));
  const [overdriveActive, setOverdriveActive] = useState<boolean>(() => GameStream.get('OVERDRIVE_ACTIVE') > 0);
  const [dashReady, setDashReady] = useState<boolean>(() => GameStream.get('DASH_COOLDOWN') <= 0.02);

  const dashBarRef = useRef<HTMLDivElement>(null);
  const dashStatusRef = useRef<HTMLSpanElement>(null);
  const dashPeakRef = useRef<number>(1);
  const overdriveBarRef = useRef<HTMLDivElement>(null);
  const overdriveTimeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const unsubCombo = GameStream.subscribe('COMBO', (val) => {
      const next = Math.max(1, Math.floor(val || 1));
      setCombo((prev) => (prev === next ? prev : next));
    });

    const unsubOverdrive = GameStream.subscribe('OVERDRIVE', (val) => {
      const clamped = Math.max(0, Math.min(100, val || 0));
      if (overdriveBarRef.current) {
        overdriveBarRef.current.style.width = `${clamped}%`;
      }
      if (overdriveTimeRef.current && GameStream.get('OVERDRIVE_ACTIVE') > 0) {
        overdriveTimeRef.current.textContent = `${((clamped / 100) * OVERDRIVE_DURATION).toFixed(1)}s`;
      }
      const rounded = Math.floor(clamped);
      setOverdrivePct((prev) => (prev === rounded ? prev : rounded));
    });

    const unsubOverdriveActive = GameStream.subscribe('OVERDRIVE_ACTIVE', (val) => {
      const active = val > 0;
      setOverdriveActive((prev) => (prev === active ? prev : active));
    });

    const unsubDash = GameStream.subscribe('DASH_COOLDOWN', (val) => {
      const cd = Math.max(0, val || 0);
      const ready = cd <= 0.02;

      if (cd > dashPeakRef.current) {
        dashPeakRef.current = cd;
      } else if (ready) {
        dashPeakRef.current = 1;
      }

      if (dashBarRef.current) {
        const fillPct = ready
          ? 100
          : Math.max(0, Math.min(100, (1 - cd / Math.max(0.01, dashPeakRef.current)) * 100));
        dashBarRef.current.style.width = `${fillPct}%`;
      }

      if (dashStatusRef.current) {
        if (ready) {
          dashStatusRef.current.innerText = '[SPACE]';
        } else if (dashPeakRef.current > 1.05) {
          dashStatusRef.current.innerText = `${cd.toFixed(1)}s`;
        } else {
          dashStatusRef.current.innerText = `${Math.round((1 - Math.min(1, cd)) * 100)}%`;
        }
      }

      setDashReady((prev) => (prev === ready ? prev : ready));
    });

    return () => {
      unsubCombo();
      unsubOverdrive();
      unsubOverdriveActive();
      unsubDash();
    };
  }, []);

  // Paint the live countdown as soon as the timer span mounts (stream ticks keep it exact after).
  useLayoutEffect(() => {
    if (!overdriveActive || !overdriveTimeRef.current) return;
    const pct = Math.max(0, Math.min(100, GameStream.get('OVERDRIVE') || 0));
    overdriveTimeRef.current.textContent = `${((pct / 100) * OVERDRIVE_DURATION).toFixed(1)}s`;
  }, [overdriveActive]);

  const handleActivateOverdrive = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    const charge = GameStream.get('OVERDRIVE');
    const isActive = GameStream.get('OVERDRIVE_ACTIVE') > 0;
    const isDead = GameStream.get('PLAYER_HEALTH') <= 0;
    if (isActive || isDead || charge < 100) {
      AudioSystem.playSound('ui_error', getPan(e));
      return;
    }
    AudioSystem.playClick(getPan(e));
    GameEventBus.emit(GameEvents.OVERDRIVE_ACTIVATED, { duration: OVERDRIVE_DURATION });
  }, []);

  if (isZenMode) return null;

  const isOverdriveReady = overdrivePct >= 100 && !overdriveActive;
  const comboStyle = getComboStyle(combo);

  return (
    <div
      role="region"
      aria-label="Combat HUD"
      className={clsx(
        'hidden md:flex items-center gap-1.5 xl:gap-2 px-2 py-0.5 rounded-sm border bg-black/75 backdrop-blur-sm min-w-0 shrink select-none',
        slowTransition,
        overdriveActive
          ? 'border-[#FFD700]/70 shadow-[0_0_16px_rgba(255,215,0,0.28)]'
          : borderColor
      )}
    >
      {/* PLAYER HULL (HP) */}
      <HullChip />

      {/* DYNAMIC COMBO BADGE */}
      <motion.div
        key={combo}
        initial={combo > 1 ? { scale: 1.16 } : false}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 480, damping: 24 }}
        title={`Combo Multiplier: x${combo}`}
        className={clsx(
          'flex items-center gap-1 h-7 px-2 rounded-sm border font-tech text-[11px] font-bold tracking-wider whitespace-nowrap shrink-0 transition-colors duration-200',
          comboStyle.container
        )}
      >
        <Flame size={11} className={clsx('shrink-0', comboStyle.accent)} aria-hidden="true" />
        <span className="tabular-nums font-header font-black text-[13px] leading-none">x{combo}</span>
        <span className="hidden xl:inline text-[10px] tracking-widest opacity-90">COMBO</span>
      </motion.div>

      {/* DASH [SPACE] PILL */}
      <div
        title={dashReady ? 'Phase Dash Ready (SPACE)' : 'Phase Dash Recharging'}
        className={clsx(
          'hidden 2xl:flex relative items-center gap-1.5 h-7 px-2 rounded-sm border overflow-hidden font-tech text-[11px] font-bold tracking-wider whitespace-nowrap shrink-0 transition-colors duration-200',
          dashReady
            ? 'border-service-cyan/55 bg-service-cyan/10 text-service-cyan shadow-[0_0_8px_rgba(0,240,255,0.22)]'
            : 'border-white/15 bg-black/70 text-gray-400'
        )}
      >
        <div
          ref={dashBarRef}
          className={clsx(
            'absolute inset-y-0 left-0 pointer-events-none transition-colors duration-200',
            dashReady ? 'bg-service-cyan/15' : 'bg-white/10'
          )}
          style={{ width: dashReady ? '100%' : '0%' }}
        />
        <Wind size={11} className={clsx('relative z-10 shrink-0', dashReady ? 'text-service-cyan' : 'text-gray-500')} aria-hidden="true" />
        <span className="relative z-10">DASH</span>
        <span
          ref={dashStatusRef}
          className={clsx(
            'relative z-10 text-[10px] tabular-nums px-1 py-0.5 rounded-[2px] border leading-none',
            dashReady
              ? 'border-service-cyan/40 bg-black/50 text-service-cyan'
              : 'border-white/10 bg-black/60 text-gray-300'
          )}
        >
          [SPACE]
        </span>
      </div>

      {/* INTERACTIVE OVERDRIVE [Q] BUTTON */}
      <motion.button
        type="button"
        onClick={handleActivateOverdrive}
        onMouseEnter={(e) => {
          if (isOverdriveReady) AudioSystem.playHover(getPan(e));
        }}
        disabled={!isOverdriveReady}
        aria-disabled={!isOverdriveReady}
        aria-label={
          overdriveActive
            ? 'Overdrive active'
            : isOverdriveReady
              ? 'Activate Overdrive (Q)'
              : `Overdrive charging: ${overdrivePct} percent`
        }
        title={
          overdriveActive
            ? 'OVERDRIVE ACTIVE'
            : isOverdriveReady
              ? 'Click or press [Q] to unleash OVERDRIVE'
              : `OVERDRIVE ${overdrivePct}% — Fill to 100% to activate [Q]`
        }
        animate={
          isOverdriveReady
            ? {
                boxShadow: [
                  '0 0 8px rgba(255,215,0,0.55), inset 0 0 8px rgba(0,240,255,0.25)',
                  '0 0 18px rgba(0,240,255,0.75), inset 0 0 12px rgba(255,215,0,0.45)',
                  '0 0 8px rgba(255,215,0,0.55), inset 0 0 8px rgba(0,240,255,0.25)',
                ],
                borderColor: ['#FFD700', '#00F0FF', '#FFD700'],
              }
            : overdriveActive
              ? {
                  boxShadow: [
                    '0 0 12px rgba(255,215,0,0.75)',
                    '0 0 20px rgba(0,240,255,0.85)',
                    '0 0 12px rgba(255,215,0,0.75)',
                  ],
                }
              : {}
        }
        transition={
          isOverdriveReady || overdriveActive
            ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }
            : undefined
        }
        className={clsx(
          'relative flex items-center gap-1.5 h-7 px-2.5 rounded-sm border overflow-hidden font-tech text-[11px] font-bold tracking-wider whitespace-nowrap shrink-0 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFD700]',
          overdriveActive
            ? 'border-[#FFD700] bg-gradient-to-r from-[#FFD700]/30 via-[#00F0FF]/25 to-[#FFD700]/30 text-white cursor-default'
            : isOverdriveReady
              ? 'border-[#FFD700] bg-gradient-to-r from-[#FFD700]/25 via-[#00F0FF]/20 to-[#FFD700]/25 text-[#FFF6C2] hover:brightness-125 cursor-pointer'
              : 'border-white/15 bg-black/75 text-gray-400 cursor-not-allowed'
        )}
      >
        {/* Smooth 60fps Charge Fill Bar */}
        <div
          ref={overdriveBarRef}
          className={clsx(
            'absolute inset-y-0 left-0 pointer-events-none transition-colors duration-200',
            overdriveActive
              ? 'bg-gradient-to-r from-[#FFD700]/45 to-[#00F0FF]/45'
              : isOverdriveReady
                ? 'bg-gradient-to-r from-[#FFD700]/35 via-[#00F0FF]/35 to-[#FFD700]/35'
                : 'bg-gradient-to-r from-[#00F0FF]/20 to-[#FFD700]/25'
          )}
          style={{ width: `${overdrivePct}%` }}
        />

        <Zap
          size={11}
          className={clsx(
            'relative z-10 shrink-0',
            overdriveActive || isOverdriveReady ? 'text-[#FFD700] fill-[#FFD700]' : 'text-gray-500'
          )}
          aria-hidden="true"
        />

        <span className="relative z-10">OVERDRIVE</span>

        <span
          className={clsx(
            'relative z-10 text-[10px] tabular-nums px-1 py-0.5 rounded-[2px] border leading-none',
            overdriveActive
              ? 'border-[#00F0FF]/70 bg-black/60 text-[#00F0FF]'
              : isOverdriveReady
                ? 'border-[#FFD700]/75 bg-black/60 text-[#FFD700]'
                : 'border-white/10 bg-black/60 text-gray-300'
          )}
        >
          {overdriveActive ? (
            <span ref={overdriveTimeRef} className="inline-block min-w-[30px] text-right text-white" />
          ) : isOverdriveReady ? '[Q]' : `${overdrivePct}%`}
        </span>
      </motion.button>
    </div>
  );
});

HeaderCombatHUD.displayName = 'HeaderCombatHUD';
