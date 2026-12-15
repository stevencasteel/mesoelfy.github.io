'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Skull, Zap, ShieldAlert, Infinity as InfinityIcon, ChevronsUp, Plus, Radio, Layers } from 'lucide-react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { getScenarioByIndex, SECTOR_SCENARIOS } from '@/engine/config/Scenarios';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { SimBeat, SimBeatTask, getSimTime, prefersReducedMotion } from '@/ui/hooks/useSimClock';
import { HUD_COLORS, getStageAccent, readableOn } from '@/ui/config/HudColors';
import {
  OD_CHIP_CATCH_S,
  OD_TARGET_ATTR,
  OD_TITLE_LAND,
  overdriveElapsed,
  overdriveRemaining,
} from '@/ui/config/OverdriveTimeline';
import { PanelStatusStrip } from '@/ui/kit/molecules/PanelStatusStrip';
import {
  BossHealthBar,
  BOSS_NAME,
  getBossPhaseColor,
  getBossPhaseLabel,
  isBossAlive,
} from './BossHealthBar';

/** Height of the docked stage band (px). page.tsx reserves this in the dashboard-scale math. */
export const STAGE_BAND_HEIGHT = 30;

const CLEARED_HOLD_MS = 6500;

/** Beat timings in SIMULATION seconds (pause-aware, in step with the fight). */
const FLASH_S = 0.55;
const HOLD_STAGE_S = 2.8;
const HOLD_PHASE_S = 3.2;
const HOLD_CLIMAX_S = 4.2;

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];

function formatSector(sector: number): string {
  const safe = Math.max(1, Math.floor(sector || 1));
  return `SECTOR ${String(safe).padStart(2, '0')}`;
}

function cleanLabel(label: string): string {
  return label.replace(/[⚠️]/g, '').trim();
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * THE single live OVERDRIVE countdown (the overdrive title flies into this chip). Text, bar and
 * the "catch" flash are written straight from the stream in sim time; only visibility goes
 * through React.
 */
const OverdriveBandChip = memo(({ active, compact = false }: { active: boolean; compact?: boolean }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const catchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = prefersReducedMotion();
    const paint = (pct: number) => {
      const clamped = Math.max(0, Math.min(100, pct || 0));
      if (timeRef.current) timeRef.current.textContent = `${overdriveRemaining(clamped).toFixed(1)}s`;
      if (barRef.current) barRef.current.style.transform = `scaleX(${clamped / 100})`;
      // Catch flash when the flying title lands (sim time from the draining meter)
      const e = overdriveElapsed(clamped);
      const k = e >= OD_TITLE_LAND ? 1 - clamp01((e - OD_TITLE_LAND) / OD_CHIP_CATCH_S) : 0;
      if (catchRef.current) catchRef.current.style.opacity = String(k * k);
      if (rootRef.current) {
        rootRef.current.style.transform = k > 0 && !reduced ? `scale(${(1 + 0.14 * k * k).toFixed(3)})` : '';
      }
    };
    const u1 = GameStream.subscribe('OVERDRIVE_ACTIVE', () => paint(GameStream.get('OVERDRIVE')));
    const u2 = GameStream.subscribe('OVERDRIVE', (v) => {
      if (GameStream.get('OVERDRIVE_ACTIVE') > 0) paint(v);
    });
    return () => {
      u1();
      u2();
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const pct = Math.max(0, Math.min(100, GameStream.get('OVERDRIVE')));
    if (timeRef.current) timeRef.current.textContent = `${overdriveRemaining(pct).toFixed(1)}s`;
    if (barRef.current) barRef.current.style.transform = `scaleX(${pct / 100})`;
  }, [active]);

  return (
    <div
      ref={rootRef}
      {...{ [OD_TARGET_ATTR]: '' }}
      className={clsx(
        'relative items-center gap-1.5 h-[22px] pl-1.5 pr-2 border overflow-hidden font-tech font-bold text-[12px] tracking-wider whitespace-nowrap shrink-0 origin-center',
        active ? 'flex' : 'hidden'
      )}
      style={{
        borderColor: '#FFFFFF',
        background: 'linear-gradient(90deg, rgba(0,240,255,0.26), rgba(255,255,255,0.12))',
        boxShadow: '0 0 14px rgba(0,240,255,0.6), inset 0 0 8px rgba(255,255,255,0.25)',
      }}
      role="timer"
      aria-label="Overdrive time remaining"
    >
      <div
        ref={barRef}
        className="absolute inset-y-0 left-0 w-full origin-left pointer-events-none"
        style={{ background: 'linear-gradient(90deg, rgba(0,240,255,0.38), rgba(255,255,255,0.22))' }}
      />
      <div
        ref={catchRef}
        className="absolute inset-0 pointer-events-none"
        style={{ opacity: 0, background: 'radial-gradient(ellipse at 50% 50%, rgba(255,255,255,0.95), rgba(0,240,255,0.6) 60%, rgba(0,240,255,0.15))' }}
      />
      <Zap size={12} className="relative z-10 text-white fill-white" aria-hidden="true" />
      {/* Boss mode: icon + countdown only, so the centred boss bar and the panel strip both fit */}
      {!compact && <span className="relative z-10 text-white meso-hud-text-shadow">OVERDRIVE</span>}
      <span ref={timeRef} className="relative z-10 text-white tabular-nums min-w-[34px] text-right meso-hud-text-shadow">
        5.5s
      </span>
    </div>
  );
});
OverdriveBandChip.displayName = 'OverdriveBandChip';

type BandMode = 'stage' | 'boss' | 'cleared' | 'failure' | 'zen';
type CalloutKind = 'stage' | 'phase' | 'climax';

interface Callout {
  seq: number;
  kind: CalloutKind;
  text: string;
  accent: string;
}

interface CalloutClock {
  seq: number;
  priority: number;
  t0: number;
  hold: number;
}

/**
 * Docked stage band. Lives in a reserved strip directly under the OS header (never floats over
 * panel title bars). It is driven by engine *state* (GameStream), so it always shows what the
 * simulation is doing right now: while a boss is alive it shows the boss phase and HP.
 *
 * Escalation beats: every stage start, every boss phase change and the sector climax hit the
 * band with an accent flash + sweep and slide in a callout chip that holds for a few seconds of
 * game time.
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
  const [overdriveActive, setOverdriveActive] = useState(() => GameStream.get('OVERDRIVE_ACTIVE') > 0);
  const [clearedSector, setClearedSector] = useState<number | null>(null);
  const [callout, setCallout] = useState<Callout | null>(null);
  const clearedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashRef = useRef<HTMLDivElement>(null);
  const sweepRef = useRef<HTMLDivElement>(null);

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

    // ---- Sim-time beat engine (flash + sweep + callout hold) ----
    let seq = 0;
    let flashT0 = -1;
    let clock: CalloutClock | null = null;

    const beatTask: SimBeatTask = (now) => {
      let alive = false;
      if (flashT0 >= 0) {
        const t = now - flashT0;
        if (t < 0 || t >= FLASH_S) {
          flashT0 = -1;
          if (flashRef.current) flashRef.current.style.opacity = '0';
          if (sweepRef.current) sweepRef.current.style.opacity = '0';
        } else {
          const k = 1 - t / FLASH_S;
          if (flashRef.current) flashRef.current.style.opacity = String(0.8 * k * k);
          if (sweepRef.current) {
            sweepRef.current.style.opacity = String(Math.min(1, k * 1.8));
            sweepRef.current.style.transform = `translateX(${(-100 + 200 * (t / FLASH_S)).toFixed(1)}%)`;
          }
          alive = true;
        }
      }
      if (clock) {
        const t = now - clock.t0;
        if (t < 0 || t >= clock.hold) {
          const doneSeq = clock.seq;
          clock = null;
          setCallout((prev) => (prev && prev.seq === doneSeq ? null : prev));
        } else {
          alive = true;
        }
      }
      return alive;
    };

    const fireBeat = (accent: string, next?: { kind: CalloutKind; text: string; priority: number; hold: number }) => {
      const now = getSimTime();
      flashT0 = now;
      if (flashRef.current) {
        flashRef.current.style.background = `linear-gradient(90deg, ${accent}55 0%, ${accent} 50%, ${accent}55 100%)`;
      }
      if (sweepRef.current) {
        sweepRef.current.style.background = `linear-gradient(90deg, transparent 0%, ${accent}00 30%, #FFFFFF 50%, ${accent}00 70%, transparent 100%)`;
      }
      if (next) {
        const curAlive = clock !== null && now >= clock.t0 && now - clock.t0 < clock.hold;
        if (!curAlive || !clock || next.priority >= clock.priority) {
          seq += 1;
          clock = { seq, priority: next.priority, t0: now, hold: next.hold };
          setCallout({ seq, kind: next.kind, text: next.text, accent });
        }
      }
      SimBeat.start(beatTask);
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
      GameStream.subscribe('OVERDRIVE_ACTIVE', (v) => {
        const next = v > 0;
        setOverdriveActive((prev) => (prev === next ? prev : next));
      }),
      // The persistent STAGE n/5 chip already names the stage, so beat callouts say what HAPPENED.
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        clearClearedTimer();
        setClearedSector(null);
        const stage = getScenarioByIndex(p.index);
        fireBeat(getStageAccent(p.id || stage.id, p.accentColor), {
          kind: 'stage',
          text: stage.isBossStage ? 'FINAL STAGE // KERNEL BREACH' : 'NEW BREACH INBOUND',
          priority: 1,
          hold: HOLD_STAGE_S,
        });
      }),
      // Phase beats outrank the climax "restored" chip: once the Overlord engages, the band says so.
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        const ph = Math.max(1, Math.min(3, Math.round(p.phase || 1)));
        fireBeat(getBossPhaseColor(ph), {
          kind: 'phase',
          text: ph <= 1 ? `BOSS ENGAGED // PHASE ${ROMAN[ph]}` : ph >= 3 ? `MELTDOWN // PHASE ${ROMAN[ph]}` : `ESCALATION // PHASE ${ROMAN[ph]}`,
          priority: ph <= 1 ? 3 : 4,
          hold: HOLD_PHASE_S,
        });
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLEARED, (payload) => {
        clearClearedTimer();
        setClearedSector(Math.max(1, Math.floor(payload.sector || 1)));
        fireBeat(HUD_COLORS.SECURE);
        clearedTimerRef.current = setTimeout(() => {
          setClearedSector(null);
          clearedTimerRef.current = null;
        }, CLEARED_HOLD_MS);
      }),
      // Boss stage start: Core restores hull + every panel, the band announces it
      GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, () => {
        fireBeat(HUD_COLORS.SECURE, {
          kind: 'climax',
          text: 'HULL & PANELS RESTORED',
          priority: 3,
          hold: HOLD_CLIMAX_S,
        });
      }),
    ];

    return () => {
      clearClearedTimer();
      SimBeat.stop(beatTask);
      unsubs.forEach((u) => u());
    };
  }, []);

  const stage = getScenarioByIndex(scenarioIndex);
  const stageTotal = SECTOR_SCENARIOS.length;
  const stageNo = Math.max(1, Math.min(stageTotal, Math.floor(scenarioIndex) + 1));

  let mode: BandMode = 'stage';
  if (isZenMode) mode = 'zen';
  else if (isFailure) mode = 'failure';
  else if (bossAlive) mode = 'boss';
  else if (clearedSector !== null) mode = 'cleared';

  let accent = getStageAccent(stage.id, stage.accentColor);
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
    accent = HUD_COLORS.SECURE;
    sectorLabel = formatSector(clearedSector ?? sector);
    eyebrow = 'THREAT NEUTRALIZED';
    title = 'SECTOR PURGED // NEXT BREACH INBOUND';
    modifier = '+2 UPGRADE POINTS';
  } else if (mode === 'failure') {
    accent = HUD_COLORS.CRITICAL;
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

  // One overdrive readout only: while the surge is live, the stage modifier chip steps aside so
  // "+50% OVERDRIVE"-style labels never compete with the countdown.
  const showModifier = !!modifier && !overdriveActive;
  const showCallout = callout !== null && mode !== 'zen' && mode !== 'failure';
  const showStageChip = mode !== 'zen';
  const isMeltdown = mode === 'boss' && bossPhase >= 3;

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
            ? isMeltdown
              ? `linear-gradient(90deg, rgba(70,6,0,0.97) 0%, rgba(18,3,1,0.97) 30%, rgba(18,3,1,0.97) 70%, rgba(70,6,0,0.97) 100%)`
              : `linear-gradient(90deg, rgba(40,6,0,0.96) 0%, rgba(8,4,2,0.96) 30%, rgba(8,4,2,0.96) 70%, rgba(40,6,0,0.96) 100%)`
            : 'rgba(5,6,10,0.95)',
        boxShadow: `0 4px 18px rgba(0,0,0,0.65), inset 0 -10px 18px -14px ${accent}`,
      }}
      data-testid="scenario-banner"
      data-mode={mode}
      data-callout={callout?.kind ?? ''}
    >
      {/* Accent hairline */}
      <div
        className={clsx('absolute inset-x-0 top-0 h-px', isMeltdown && 'meso-danger-pulse-fast')}
        style={{ background: `linear-gradient(90deg, transparent, ${accent}AA 20%, ${accent} 50%, ${accent}AA 80%, transparent)` }}
      />
      {/* Phase III: molten under-glow pulsing along the band floor */}
      {isMeltdown && (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[2px] meso-danger-pulse-fast"
          style={{ background: 'linear-gradient(90deg, #C8102E, #FF3B30 30%, #FFE7E4 50%, #FF3B30 70%, #C8102E)', boxShadow: '0 0 12px rgba(255,59,48,0.9)' }}
        />
      )}
      {/* CRT scanlines */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.28)_50%)] bg-[length:100%_3px] opacity-40" />
      {/* Beat flash + white sweep (sim-time driven) */}
      <div ref={flashRef} className="absolute inset-0" style={{ opacity: 0 }} />
      <div ref={sweepRef} className="absolute inset-0 will-change-transform" style={{ opacity: 0, transform: 'translateX(-100%)' }} />

      <div className="relative z-10 h-full w-full max-w-[1600px] mx-auto px-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 font-tech">
        {/* LEFT: sector + persistent STAGE n/5 + (escalation callout | modifier / boss phase) */}
        <div className="flex items-center gap-2 min-w-0 overflow-hidden text-[11px] font-bold tracking-[0.14em] uppercase whitespace-nowrap">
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
          <span className="meso-hud-text-shadow shrink-0" style={{ color: accent }}>
            {sectorLabel}
          </span>
          {showStageChip && (
            <span
              className="inline-flex items-center gap-1 h-[20px] px-1.5 shrink-0 border tabular-nums tracking-[0.08em] text-white meso-hud-text-shadow"
              style={{ borderColor: `${accent}B3`, backgroundColor: `${accent}26`, boxShadow: `inset 0 0 8px ${accent}33` }}
              aria-label={`Stage ${stageNo} of ${stageTotal}${stage.isBossStage ? ', boss stage' : ''}`}
              data-testid="stage-counter"
            >
              {stage.isBossStage ? (
                <Skull size={11} strokeWidth={2.5} style={{ color: accent }} className="shrink-0" aria-hidden="true" />
              ) : (
                <Layers size={11} strokeWidth={2.5} style={{ color: accent }} className="shrink-0" aria-hidden="true" />
              )}
              <span>STAGE</span>
              <span style={{ color: accent }}>
                {stageNo}/{stageTotal}
              </span>
            </span>
          )}
          {showCallout && callout ? (
            <span
              key={`callout-${callout.seq}`}
              role="status"
              className="inline-flex items-center gap-1 h-[20px] pl-1.5 pr-2 min-w-0 font-black tracking-[0.12em] meso-band-callout-in"
              style={{ backgroundColor: callout.accent, color: readableOn(callout.accent), boxShadow: `0 0 14px ${callout.accent}AA, inset 0 0 0 1px rgba(255,255,255,0.55)` }}
            >
              {callout.kind === 'climax' ? (
                <Plus size={12} strokeWidth={3.5} className="shrink-0" aria-hidden="true" />
              ) : callout.kind === 'phase' ? (
                <ChevronsUp size={13} strokeWidth={3} className="shrink-0" aria-hidden="true" />
              ) : (
                <Radio size={12} strokeWidth={3} className="shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{callout.text}</span>
            </span>
          ) : mode === 'boss' ? (
            <span
              className={clsx('truncate min-w-0 tracking-[0.1em]', isMeltdown && 'meso-signal-flicker')}
              style={{ color: accent, textShadow: `0 0 8px ${accent}99, 0 1px 2px #000` }}
            >
              {phaseLabel}
            </span>
          ) : showModifier ? (
            <span
              className="inline-flex items-center h-[20px] px-2 min-w-0 tracking-wider border truncate"
              style={{
                color: accent,
                borderColor: `${accent}99`,
                backgroundColor: `${accent}1F`,
                textShadow: `0 0 8px ${accent}66, 0 1px 2px #000`,
              }}
            >
              {modifier}
            </span>
          ) : mode === 'failure' || mode === 'zen' ? (
            <>
              <span className="hidden xl:inline text-white/35">{'//'}</span>
              <span className="hidden xl:inline text-white/80 meso-hud-text-shadow truncate">{eyebrow}</span>
            </>
          ) : null}
        </div>

        {/* CENTER: stage title, or the boss name + its HP meter (classic centred boss bar) */}
        <div className="flex items-center justify-center gap-2.5 whitespace-nowrap min-w-0">
          {mode === 'boss' && (
            <Skull
              size={14}
              className={clsx('shrink-0', isMeltdown && 'meso-danger-pulse-fast')}
              style={{ color: accent, filter: `drop-shadow(0 0 6px ${accent})` }}
              aria-hidden="true"
            />
          )}
          <span
            key={contentKey}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="font-header font-black text-[14px] tracking-[0.12em] uppercase text-white leading-none meso-band-title-in"
            style={{ textShadow: `0 0 10px ${accent}88, 0 1px 2px #000` }}
          >
            {title}
            {mode === 'boss' && <span className="sr-only">{` — ${phaseLabel}`}</span>}
          </span>
          {mode === 'boss' && <BossHealthBar phase={bossPhase} />}
        </div>

        {/* RIGHT: overdrive countdown + HUD-level copy of the five panel states */}
        <div className="flex items-center justify-end gap-2.5 min-w-0">
          <OverdriveBandChip active={overdriveActive} compact={mode === 'boss'} />
          {mode !== 'zen' && (
            <div className="flex items-center justify-end min-w-0 overflow-hidden" data-testid="panel-status-slot">
              {/* Full size from 1280px up; scaled (from the right edge) on narrower desktops */}
              <div className="origin-right max-xl:scale-[0.84]">
                <PanelStatusStrip />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

ScenarioBanner.displayName = 'ScenarioBanner';
