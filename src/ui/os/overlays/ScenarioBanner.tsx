'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';

interface BannerData {
  key: number;
  kind: 'scenario' | 'cleared' | 'boss_phase';
  sectorLabel: string;
  eyebrow: string;
  title: string;
  modifierLabel: string;
  accentColor: string;
}

const BANNER_DURATION_MS = 3200;

function formatSector(sector: number): string {
  const safe = Math.max(1, Math.floor(sector || 1));
  return `SECTOR ${String(safe).padStart(2, '0')}`;
}

export const ScenarioBanner: React.FC = () => {
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [bossHp, setBossHp] = useState<number>(() => GameStream.get('BOSS_HP'));
  const [bossMaxHp, setBossMaxHp] = useState<number>(() => GameStream.get('BOSS_MAX_HP'));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const clearBannerTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const showBanner = (next: Omit<BannerData, 'key'>) => {
      clearBannerTimer();
      seqRef.current += 1;
      setBanner({ ...next, key: seqRef.current });
      timerRef.current = setTimeout(() => {
        setBanner(null);
        timerRef.current = null;
      }, BANNER_DURATION_MS);
    };

    const unsubs = [
      GameStream.subscribe('BOSS_HP', setBossHp),
      GameStream.subscribe('BOSS_MAX_HP', setBossMaxHp),

      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (payload) => {
        const isBoss = payload.id === 'BOSS_OVERLORD';
        showBanner({
          kind: 'scenario',
          sectorLabel: formatSector(payload.sector),
          eyebrow: isBoss ? 'CRITICAL KERNEL ALERT' : 'BREACH DETECTED',
          title: payload.label,
          modifierLabel: payload.modifierLabel,
          accentColor: payload.accentColor || '#00F0FF',
        });
      }),

      GameEventBus.subscribe(GameEvents.SECTOR_CLEARED, (payload) => {
        showBanner({
          kind: 'cleared',
          sectorLabel: formatSector(payload.sector),
          eyebrow: 'THREAT NEUTRALIZED',
          title: 'SECTOR PURGED // NEXT BREACH INBOUND',
          modifierLabel: '+2 UPGRADE POINTS',
          accentColor: '#78F654',
        });
      }),

      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (payload) => {
        const sector = Math.max(1, GameStream.get('SECTOR') || 1);
        const phaseColor =
          payload.phase >= 3 ? '#FF003C' : payload.phase === 2 ? '#FF8A00' : '#FFD700';

        showBanner({
          kind: 'boss_phase',
          sectorLabel: formatSector(sector),
          eyebrow: 'OVERLORD ESCALATION',
          title: payload.label || `DAEMON_OVERLORD // PHASE ${payload.phase}`,
          modifierLabel: `BOSS PHASE ${payload.phase}`,
          accentColor: phaseColor,
        });
      }),

      GameEventBus.subscribe(GameEvents.GAME_OVER, () => {
        clearBannerTimer();
        setBanner(null);
      }),
    ];

    return () => {
      clearBannerTimer();
      unsubs.forEach((unsub) => unsub());
    };
  }, []);

  const accent = banner?.accentColor ?? '#00F0FF';
  const isBossActive = bossMaxHp > 0 && bossHp > 0;

  return (
    <div
      className={`fixed left-1/2 -translate-x-1/2 z-[75] pointer-events-none select-none w-max max-w-[min(92vw,44rem)] flex justify-center transition-[top] duration-300 ease-out ${
        isBossActive ? 'top-[108px]' : 'top-[50px]'
      }`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="scenario-banner"
    >
      <AnimatePresence mode="wait">
        {banner && (
          <motion.div
            key={banner.key}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -12, scale: 0.97 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -8, scale: 0.98 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0.15 }
                : { duration: 0.24, ease: [0.16, 1, 0.3, 1] }
            }
            className="relative overflow-hidden bg-[#06070B]/90 backdrop-blur-md border font-mono px-4 py-1.5"
            style={{
              borderColor: `${accent}88`,
              boxShadow: `0 4px 24px rgba(0, 0, 0, 0.65), 0 0 20px ${accent}2A, inset 0 0 14px ${accent}12`,
            }}
          >
            {/* CRT Scanline Overlay */}
            <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.22)_50%)] bg-[length:100%_4px] opacity-30" />

            {/* Top accent hairline */}
            <div
              className="absolute inset-x-0 top-0 h-[1.5px]"
              style={{
                background: `linear-gradient(90deg, transparent, ${accent}, transparent)`,
              }}
            />

            {/* Sleek Corner Brackets */}
            <span
              className="absolute top-0.5 left-0.5 w-1.5 h-1.5 border-t border-l"
              style={{ borderColor: accent }}
            />
            <span
              className="absolute top-0.5 right-0.5 w-1.5 h-1.5 border-t border-r"
              style={{ borderColor: accent }}
            />
            <span
              className="absolute bottom-0.5 left-0.5 w-1.5 h-1.5 border-b border-l"
              style={{ borderColor: accent }}
            />
            <span
              className="absolute bottom-0.5 right-0.5 w-1.5 h-1.5 border-b border-r"
              style={{ borderColor: accent }}
            />

            {/* Compact Horizontal Tactical Ribbon Content */}
            <div className="relative z-10 flex flex-wrap sm:flex-nowrap items-center justify-center sm:justify-between gap-x-2.5 gap-y-1">
              {/* Left: Sector & Eyebrow */}
              <div className="flex items-center gap-1.5 text-[10px] tracking-[0.16em] uppercase shrink-0">
                <span
                  className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: accent,
                    boxShadow: `0 0 8px ${accent}`,
                  }}
                />
                <span className="font-bold whitespace-nowrap" style={{ color: accent }}>
                  {banner.sectorLabel}
                </span>
                <span className="text-white/30">{'//'}</span>
                <span className="hidden md:inline text-white/70 whitespace-nowrap">
                  {banner.eyebrow}
                </span>
              </div>

              {/* Divider */}
              <span
                className="hidden sm:inline-block w-px h-3.5 shrink-0 opacity-40"
                style={{ backgroundColor: accent }}
                aria-hidden="true"
              />

              {/* Center: Scenario Title */}
              <div
                className="font-header font-black text-xs md:text-[13px] tracking-[0.12em] uppercase text-white whitespace-nowrap truncate max-w-[52vw] sm:max-w-[24rem]"
                style={{ textShadow: `0 0 10px ${accent}55` }}
              >
                {banner.title}
              </div>

              {/* Right: Modifier Badge */}
              {banner.modifierLabel && (
                <span
                  className="inline-flex items-center px-2 py-0.5 text-[9px] font-bold tracking-wider uppercase border rounded-[2px] whitespace-nowrap shrink-0"
                  style={{
                    color: accent,
                    borderColor: `${accent}88`,
                    backgroundColor: `${accent}1A`,
                    textShadow: `0 0 8px ${accent}66`,
                  }}
                >
                  {banner.modifierLabel}
                </span>
              )}
            </div>

            {/* Depleting 3.2s progress bar */}
            {!prefersReducedMotion ? (
              <motion.div
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: BANNER_DURATION_MS / 1000, ease: 'linear' }}
                className="absolute inset-x-0 bottom-0 h-[2px] origin-left"
                style={{ backgroundColor: accent }}
              />
            ) : (
              <div
                className="absolute inset-x-0 bottom-0 h-[2px] opacity-70"
                style={{ backgroundColor: accent }}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

ScenarioBanner.displayName = 'ScenarioBanner';
