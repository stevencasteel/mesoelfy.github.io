'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Skull, Zap, ShieldAlert, Infinity as InfinityIcon } from 'lucide-react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { getScenarioByIndex } from '@/engine/config/Scenarios';
import { useGameStore } from '@/engine/state/game/useGameStore';
import {
  BossHealthBar,
  BOSS_NAME,
  getBossPhaseColor,
  getBossPhaseLabel,
  isBossAlive,
} from './BossHealthBar';

/** Height of the docked stage band (px). page.tsx reserves this in the dashboard-scale math. */
export const STAGE_BAND_HEIGHT = 30;

/** Engine constant mirrored from PlayerAbilitySystem: OVERDRIVE % == remaining / 5.5s. */
const OVERDRIVE_DURATION_S = 5.5;

const CLEARED_HOLD_MS = 6500;

function formatSector(sector: number): string {
  const safe = Math.max(1, Math.floor(sector || 1));
  return `SECTOR ${String(safe).padStart(2, '0')}`;
}

function cleanLabel(label: string): string {
  return label.replace(/[⚠️]/g, '').trim();
}

/**
 * Live OVERDRIVE countdown chip. Text + bar are written directly from the stream (sim-time
 * accurate), only visibility goes through React.
 */
const OverdriveBandChip = memo(() => {
  const [active, setActive] = useState(() => GameStream.get('OVERDRIVE_ACTIVE') > 0);
  const timeRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const paint = (pct: number) => {
      const clamped = Math.max(0, Math.min(100, pct || 0));
      if (timeRef.current) timeRef.current.textContent = `${((clamped / 100) * OVERDRIVE_DURATION_S).toFixed(1)}s`;
      if (barRef.current) barRef.current.style.transform = `scaleX(${clamped / 100})`;
    };
    const u1 = GameStream.subscribe('OVERDRIVE_ACTIVE', (v) => {
      const next = v > 0;
      setActive((prev) => (prev === next ? prev : next));
      paint(GameStream.get('OVERDRIVE'));
    });
    const u2 = GameStream.subscribe('OVERDRIVE', (v) => {
      if (GameStream.get('OVERDRIVE_ACTIVE') > 0) paint(v);
    });
    return () => {
      u1();
      u2();
    };
  }, []);

  useEffect(() => {
    if (active) {
      const pct = GameStream.get('OVERDRIVE');
      if (timeRef.current) timeRef.current.textContent = `${((pct / 100) * OVERDRIVE_DURATION_S).toFixed(1)}s`;
      if (barRef.current) barRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
    }
  }, [active]);

  return (
    <div
      className={clsx(
        'relative items-center gap-1.5 h-[22px] pl-1.5 pr-2 border overflow-hidden font-tech font-bold text-[12px] tracking-wider whitespace-nowrap shrink-0',
        active ? 'flex' : 'hidden'
      )}
      style={{
        borderColor: '#FFD700',
        background: 'linear-gradient(90deg, rgba(255,215,0,0.28), rgba(0,240,255,0.18))',
        boxShadow: '0 0 14px rgba(255,215,0,0.55), inset 0 0 8px rgba(0,240,255,0.3)',
      }}
      role="timer"
      aria-label="Overdrive time remaining"
    >
      <div
        ref={barRef}
        className="absolute inset-y-0 left-0 w-full origin-left pointer-events-none"
        style={{ background: 'linear-gradient(90deg, rgba(255,215,0,0.35), rgba(0,240,255,0.3))' }}
      />
      <Zap size={12} className="relative z-10 text-[#FFD700] fill-[#FFD700]" aria-hidden="true" />
      <span className="relative z-10 text-[#FFF6C2] meso-hud-text-shadow">OVERDRIVE</span>
      <span ref={timeRef} className="relative z-10 text-white tabular-nums min-w-[34px] text-right meso-hud-text-shadow">
        5.5s
      </span>
    </div>
  );
});
OverdriveBandChip.displayName = 'OverdriveBandChip';

type BandMode = 'stage' | 'boss' | 'cleared' | 'failure' | 'zen';

/**
 * Docked stage band. Lives in a reserved strip directly under the OS header (never floats over
 * panel title bars). It is driven by engine *state* (GameStream), not only by events, so it always
 * shows what the simulation is doing right now: while a boss is alive it shows the boss phase and
 * HP — never a breach label.
 */
export const ScenarioBanner: React.FC = () => {
  const isZenMode = useGameStore((s) => s.isZenMode);
  const [sector, setSector] = useState(() => Math.max(1, GameStream.get('SECTOR') || 1));
  const [scenarioIndex, setScenarioIndex] = useState(() => GameStream.get('SCENARIO_INDEX'));
  const [bossAlive, setBossAlive] = useState(() =>
    isBossAlive(GameStream.get('BOSS_HP'), GameStream.get('BOSS_MAX_HP'), GameStream.get('BOSS_PHASE'))
  );
  const [bossPhase, setBossPhase] = useState(() => GameStream.get('BOSS_PHASE'));
  const [isFailure, setIsFailure] = useState(() => GameStream.get('SYSTEM_INTEGRITY') <= 0);
  const [clearedSector, setClearedSector] = useState<number | null>(null);
  const [flashSeq, setFlashSeq] = useState(0);
  const clearedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let hp = GameStream.get('BOSS_HP');
    let maxHp = GameStream.get('BOSS_MAX_HP');
    let phase = GameStream.get('BOSS_PHASE');
    const syncBoss = () => {
      const alive = isBossAlive(hp, maxHp, phase);
      setBossAlive((prev) => (prev === alive ? prev : alive));
    };

    const clearClearedTimer = () => {
      if (clearedTimerRef.current !== null) {
        clearTimeout(clearedTimerRef.current);
        clearedTimerRef.current = null;
      }
    };

    const unsubs = [
      GameStream.subscribe('SECTOR', (v) => {
        const next = Math.max(1, Math.floor(v || 1));
        setSector((prev) => (prev === next ? prev : next));
      }),
      GameStream.subscribe('SCENARIO_INDEX', (v) => {
        const next = Math.max(0, Math.floor(v || 0));
        setScenarioIndex((prev) => (prev === next ? prev : next));
      }),
      GameStream.subscribe('BOSS_HP', (v) => {
        hp = v;
        syncBoss();
      }),
      GameStream.subscribe('BOSS_MAX_HP', (v) => {
        maxHp = v;
        syncBoss();
      }),
      GameStream.subscribe('BOSS_PHASE', (v) => {
        phase = v;
        const next = Math.max(0, Math.round(v || 0));
        setBossPhase((prev) => (prev === next ? prev : next));
        syncBoss();
      }),
      GameStream.subscribe('SYSTEM_INTEGRITY', (v) => {
        const failed = v <= 0;
        setIsFailure((prev) => (prev === failed ? prev : failed));
      }),
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, () => {
        clearClearedTimer();
        setClearedSector(null);
        setFlashSeq((n) => n + 1);
      }),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, () => {
        setFlashSeq((n) => n + 1);
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLEARED, (payload) => {
        clearClearedTimer();
        setClearedSector(Math.max(1, Math.floor(payload.sector || 1)));
        setFlashSeq((n) => n + 1);
        clearedTimerRef.current = setTimeout(() => {
          setClearedSector(null);
          clearedTimerRef.current = null;
        }, CLEARED_HOLD_MS);
      }),
    ];

    return () => {
      clearClearedTimer();
      unsubs.forEach((u) => u());
    };
  }, []);

  const stage = getScenarioByIndex(scenarioIndex);

  let mode: BandMode = 'stage';
  if (isZenMode) mode = 'zen';
  else if (isFailure) mode = 'failure';
  else if (bossAlive) mode = 'boss';
  else if (clearedSector !== null) mode = 'cleared';

  let accent = stage.accentColor || '#00F0FF';
  let eyebrow = stage.isBossStage ? 'CRITICAL KERNEL ALERT' : 'BREACH DETECTED';
  let title = stage.isBossStage ? `KERNEL BREACH // ${BOSS_NAME}` : cleanLabel(stage.label);
  let modifier = stage.modifierLabel;
  let sectorLabel = formatSector(sector);

  if (mode === 'boss') {
    accent = getBossPhaseColor(bossPhase);
    eyebrow = 'CRITICAL KERNEL ALERT';
    title = BOSS_NAME;
    modifier = '';
  } else if (mode === 'cleared') {
    accent = '#78F654';
    sectorLabel = formatSector(clearedSector ?? sector);
    eyebrow = 'THREAT NEUTRALIZED';
    title = 'SECTOR PURGED // NEXT BREACH INBOUND';
    modifier = '+2 UPGRADE POINTS';
  } else if (mode === 'failure') {
    accent = '#FF003C';
    eyebrow = 'KERNEL OFFLINE';
    title = 'SYSTEM FAILURE // CONNECTION LOST';
    modifier = '';
  } else if (mode === 'zen') {
    accent = '#BC86BA';
    sectorLabel = 'ZEN_OS';
    eyebrow = 'PEACE PROTOCOL';
    title = 'HOSTILES DORMANT // STRESS DISSOLVING';
    modifier = '';
  }

  const phaseLabel = getBossPhaseLabel(bossPhase);
  const contentKey = `${mode}-${scenarioIndex}-${bossPhase}-${sector}`;

  return (
    <div
      className="relative w-full overflow-hidden border-b select-none pointer-events-none"
      style={{
        height: STAGE_BAND_HEIGHT,
        borderColor: `${accent}70`,
        background:
          mode === 'boss'
            ? `linear-gradient(90deg, rgba(40,0,10,0.96) 0%, rgba(8,2,6,0.96) 30%, rgba(8,2,6,0.96) 70%, rgba(40,0,10,0.96) 100%)`
            : 'rgba(5,6,10,0.95)',
        boxShadow: `0 4px 18px rgba(0,0,0,0.65), inset 0 -10px 18px -14px ${accent}`,
      }}
      data-testid="scenario-banner"
      data-mode={mode}
    >
      {/* Accent hairline */}
      <div
        className="absolute inset-x-0 top-0 h-px"
        style={{ background: `linear-gradient(90deg, transparent, ${accent}AA 20%, ${accent} 50%, ${accent}AA 80%, transparent)` }}
      />
      {/* CRT scanlines */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.28)_50%)] bg-[length:100%_3px] opacity-40" />
      {/* Change sweep (re-keyed on every stage / phase change) */}
      <div
        key={`sweep-${flashSeq}`}
        className="absolute inset-0 meso-band-sweep"
        style={{ background: `linear-gradient(90deg, transparent 0%, ${accent}55 45%, ${accent}AA 50%, ${accent}55 55%, transparent 100%)` }}
      />

      <div className="relative z-10 h-full w-full max-w-[1600px] mx-auto px-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 font-tech">
        {/* LEFT: sector + eyebrow */}
        <div className="flex items-center gap-2 min-w-0 text-[11px] font-bold tracking-[0.14em] uppercase whitespace-nowrap">
          {mode === 'boss' || mode === 'failure' ? (
            <ShieldAlert size={13} style={{ color: accent }} className="shrink-0 meso-danger-pulse-fast" aria-hidden="true" />
          ) : mode === 'zen' ? (
            <InfinityIcon size={13} style={{ color: accent }} className="shrink-0" aria-hidden="true" />
          ) : (
            <span
              className="inline-block w-2 h-2 rounded-full shrink-0 meso-danger-pulse"
              style={{ backgroundColor: accent, boxShadow: `0 0 8px ${accent}` }}
            />
          )}
          <span className="meso-hud-text-shadow" style={{ color: accent }}>
            {sectorLabel}
          </span>
          <span className="hidden xl:inline text-white/35">{'//'}</span>
          <span className="hidden xl:inline text-white/80 meso-hud-text-shadow truncate">{eyebrow}</span>
        </div>

        {/* CENTER: title (never truncated — band is sized for the longest label) */}
        <div
          key={contentKey}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex items-center justify-center gap-2.5 whitespace-nowrap meso-band-title-in"
        >
          {mode === 'boss' && (
            <Skull size={14} className="shrink-0" style={{ color: accent, filter: `drop-shadow(0 0 6px ${accent})` }} aria-hidden="true" />
          )}
          <span
            className="font-header font-black text-[14px] tracking-[0.12em] uppercase text-white leading-none"
            style={{ textShadow: `0 0 10px ${accent}88, 0 1px 2px #000` }}
          >
            {title}
          </span>
          {mode === 'boss' && (
            <>
              <span className="text-white/30 text-[12px]">|</span>
              <span
                className={clsx('font-tech font-bold text-[12px] tracking-[0.1em] leading-none', bossPhase >= 3 && 'meso-signal-flicker')}
                style={{ color: accent, textShadow: `0 0 8px ${accent}99, 0 1px 2px #000` }}
              >
                {phaseLabel}
              </span>
            </>
          )}
        </div>

        {/* RIGHT: overdrive timer + modifier / boss HP */}
        <div className="flex items-center justify-end gap-2.5 min-w-0">
          <OverdriveBandChip />
          {mode === 'boss' ? (
            <BossHealthBar phase={bossPhase} />
          ) : (
            modifier && (
              <span
                className="inline-flex items-center h-[20px] px-2 text-[11px] font-bold tracking-wider uppercase border whitespace-nowrap shrink-0"
                style={{
                  color: accent,
                  borderColor: `${accent}99`,
                  backgroundColor: `${accent}1F`,
                  textShadow: `0 0 8px ${accent}66, 0 1px 2px #000`,
                }}
              >
                {modifier}
              </span>
            )
          )}
        </div>
      </div>
    </div>
  );
};

ScenarioBanner.displayName = 'ScenarioBanner';
