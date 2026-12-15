'use client';

import React, { useEffect, useRef, useState } from 'react';
import { GameStream } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { getScenarioByIndex } from '@/engine/config/Scenarios';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { SimBeat, SimBeatTask, getSimTime, prefersReducedMotion } from '@/ui/hooks/useSimClock';
import { isBossAlive } from './BossHealthBar';

/** <html> flags (globals.css keys the boss-stage mood and the phase-III panel interference off these). */
export const BOSS_STAGE_ATTR = 'data-meso-boss-stage';
export const BOSS_PHASE_ATTR = 'data-meso-boss-phase';
export const CHROMA_ATTR = 'data-meso-chroma';

const HEADER_TOTAL_H = 78; // header row + docked stage band
const FOOTER_H = 32;

/** RGB-split flash on a boss phase escalation (simulation seconds). */
const CHROMA_S = 0.42;

const isBossStageIndex = (idx: number): boolean => {
  try {
    return !!getScenarioByIndex(Math.max(0, Math.floor(idx || 0)))?.isBossStage;
  } catch {
    return false;
  }
};

const livePhase = (): number => {
  const hp = GameStream.get('BOSS_HP');
  const max = GameStream.get('BOSS_MAX_HP');
  const ph = GameStream.get('BOSS_PHASE');
  return isBossAlive(hp, max, ph) ? Math.max(1, Math.min(3, Math.round(ph))) : 0;
};

const HAZARD_RED =
  'repeating-linear-gradient(-45deg, rgba(255,59,48,0.9) 0px, rgba(255,59,48,0.9) 7px, rgba(18,2,0,0.92) 7px, rgba(18,2,0,0.92) 14px)';

const RAIL_STYLE: React.CSSProperties = {
  top: HEADER_TOTAL_H,
  bottom: FOOTER_H,
  background: 'linear-gradient(180deg, #FF3B30 0%, #FF5A1F 30%, #FFD27A 50%, #FF5A1F 70%, #FF3B30 100%)',
  boxShadow: '0 0 18px rgba(255,59,48,0.9), 0 0 36px rgba(255,90,31,0.5)',
};

const TAG_STYLE: React.CSSProperties = {
  writingMode: 'vertical-rl',
  fontFamily: 'var(--font-jetbrains), monospace',
  fontWeight: 800,
  fontSize: 11,
  letterSpacing: '0.42em',
  whiteSpace: 'nowrap',
  color: '#FF6A4D',
  textShadow: '0 0 8px rgba(255,59,48,0.9), 0 1px 2px #000',
  opacity: 0.8,
};

const CORNERS = [
  { pos: { top: HEADER_TOTAL_H + 12, left: 12 }, cls: 'border-t-[3px] border-l-[3px]' },
  { pos: { top: HEADER_TOTAL_H + 12, right: 12 }, cls: 'border-t-[3px] border-r-[3px]' },
  { pos: { bottom: FOOTER_H + 12, left: 12 }, cls: 'border-b-[3px] border-l-[3px]' },
  { pos: { bottom: FOOTER_H + 12, right: 12 }, cls: 'border-b-[3px] border-r-[3px]' },
] as const;

/**
 * BOSS CLIMAX screen treatment.
 *
 * - Whole boss stage: the arena backdrop (below the panels, above the floor canvas) sinks into a
 *   darker crimson mood.
 * - Phase III (SYSTEM_MELTDOWN): pulsing red edge vignette, molten rails + hazard tape and corner
 *   brackets. Everything is on the screen EDGES and sits below the entity canvas, so the arena
 *   centre, the boss and the player are never covered or colour-graded.
 * - Every escalation (phase II / III): a brief chromatic-aberration / RGB-split flash, timed in
 *   simulation seconds.
 * - Panels glitch intermittently during phase III via <html data-meso-boss-phase="3"> (CSS only).
 */
export const BossClimaxOverlay: React.FC = () => {
  const isZenMode = useGameStore((s) => s.isZenMode);
  const isGameOver = useGameStore((s) => s.systemIntegrity <= 0);
  const [bossStage, setBossStage] = useState(() => isBossStageIndex(GameStream.get('SCENARIO_INDEX')));
  const [phase, setPhase] = useState(livePhase);
  const chromaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const reduced = prefersReducedMotion();
    const syncPhase = () => {
      const next = livePhase();
      setPhase((prev) => (prev === next ? prev : next));
    };

    let t0 = -1;
    let strength = 1;
    let level = 0;
    const setLevel = (next: number) => {
      if (next === level) return;
      level = next;
      if (next > 0) root.setAttribute(CHROMA_ATTR, String(next));
      else root.removeAttribute(CHROMA_ATTR);
    };

    const task: SimBeatTask = (now) => {
      const el = chromaRef.current;
      const t = now - t0;
      if (t0 < 0 || t < 0 || t >= CHROMA_S) {
        t0 = -1;
        if (el) {
          el.style.opacity = '0';
          el.style.display = 'none';
        }
        setLevel(0);
        return false;
      }
      const k = 1 - t / CHROMA_S;
      if (el) {
        el.style.display = 'block';
        el.style.opacity = (strength * (0.35 + 0.65 * k)).toFixed(3);
        // Split collapses back to zero
        el.style.transform = reduced ? '' : `translateX(${(Math.sin(t * 90) * 6 * k).toFixed(1)}px)`;
      }
      setLevel(reduced ? 0 : k > 0.5 ? 2 : 1);
      return true;
    };

    const unsubs = [
      GameStream.subscribe('SCENARIO_INDEX', (v) => {
        const next = isBossStageIndex(v);
        setBossStage((prev) => (prev === next ? prev : next));
      }),
      GameStream.subscribe('BOSS_HP', syncPhase),
      GameStream.subscribe('BOSS_MAX_HP', syncPhase),
      GameStream.subscribe('BOSS_PHASE', syncPhase),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        const ph = Math.round(p.phase || 0);
        if (ph < 2) return;
        strength = ph >= 3 ? 1 : 0.7;
        t0 = getSimTime();
        SimBeat.start(task);
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
      SimBeat.stop(task);
      root.removeAttribute(CHROMA_ATTR);
    };
  }, []);

  const stageOn = bossStage && !isZenMode && !isGameOver;
  const meltdown = stageOn && phase >= 3;

  useEffect(() => {
    const root = document.documentElement;
    if (stageOn) root.setAttribute(BOSS_STAGE_ATTR, '1');
    else root.removeAttribute(BOSS_STAGE_ATTR);
    if (stageOn && phase > 0) root.setAttribute(BOSS_PHASE_ATTR, String(phase));
    else root.removeAttribute(BOSS_PHASE_ATTR);
  }, [stageOn, phase]);

  useEffect(
    () => () => {
      const root = document.documentElement;
      root.removeAttribute(BOSS_STAGE_ATTR);
      root.removeAttribute(BOSS_PHASE_ATTR);
    },
    []
  );

  return (
    <>
      {/* BOSS STAGE MOOD: below the panels (z-30), above the floor canvas (z-0) */}
      {stageOn && (
        <div className="fixed inset-0 z-[5] pointer-events-none select-none meso-crimson-in" aria-hidden="true" data-testid="boss-backdrop">
          <div
            className="absolute inset-0"
            style={{
              mixBlendMode: 'screen',
              background:
                'radial-gradient(ellipse 78% 58% at 50% 0%, rgba(112,8,0,0.6) 0%, rgba(58,4,0,0.28) 46%, transparent 76%), radial-gradient(ellipse 85% 46% at 50% 100%, rgba(120,10,0,0.5) 0%, transparent 72%)',
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 72% 72% at 50% 50%, rgba(10,0,0,0) 34%, rgba(12,0,0,0.28) 74%, rgba(6,0,0,0.5) 100%)',
            }}
          />
          {meltdown && (
            <div
              className="absolute inset-0 meso-meltdown-breathe"
              style={{
                mixBlendMode: 'screen',
                background:
                  'radial-gradient(ellipse 64% 62% at 50% 52%, rgba(150,16,0,0.34), transparent 72%), linear-gradient(180deg, rgba(96,6,0,0.4), rgba(40,2,0,0.16) 50%, rgba(120,10,0,0.46))',
              }}
            />
          )}
        </div>
      )}

      {/* PHASE III MELTDOWN: screen edges only, above the panels, below the entity canvas (z-60) */}
      {meltdown && (
        <div
          className="fixed inset-0 z-[56] pointer-events-none select-none overflow-hidden meso-crimson-in"
          aria-hidden="true"
          data-testid="meltdown-overlay"
        >
          {/* Pulsing red side vignette (the side margins), centre untouched */}
          <div
            className="absolute inset-x-0 meso-meltdown-pulse"
            style={{
              top: HEADER_TOTAL_H,
              bottom: FOOTER_H,
              background:
                'linear-gradient(90deg, rgba(160,12,0,0.66) 0%, rgba(255,48,20,0.34) 3.5%, rgba(255,48,20,0.13) 8%, transparent 13.5%, transparent 86.5%, rgba(255,48,20,0.13) 92%, rgba(255,48,20,0.34) 96.5%, rgba(160,12,0,0.66) 100%)',
            }}
          />
          {/* Thin top / bottom heat bleed */}
          <div
            className="absolute inset-x-0 h-[22px] meso-meltdown-pulse"
            style={{ top: HEADER_TOTAL_H, background: 'linear-gradient(180deg, rgba(255,48,20,0.32), transparent)' }}
          />
          <div
            className="absolute inset-x-0 h-[22px] meso-meltdown-pulse"
            style={{ bottom: FOOTER_H, background: 'linear-gradient(0deg, rgba(255,48,20,0.32), transparent)' }}
          />
          {/* Molten side rails */}
          <div className="absolute left-0 w-[5px] meso-meltdown-pulse" style={RAIL_STYLE} />
          <div className="absolute right-0 w-[5px] meso-meltdown-pulse" style={RAIL_STYLE} />
          {/* Red hazard tape under the stage band and above the footer */}
          <div className="absolute inset-x-0 h-[4px] opacity-90" style={{ top: HEADER_TOTAL_H, backgroundImage: HAZARD_RED }} />
          <div className="absolute inset-x-0 h-[4px] opacity-90" style={{ bottom: FOOTER_H, backgroundImage: HAZARD_RED }} />
          {/* Corner brackets */}
          {CORNERS.map(({ pos, cls }, i) => (
            <div
              key={`mc-${i}`}
              className={`absolute w-12 h-12 border-[#FF5A1F] ${cls} meso-danger-pulse-fast`}
              style={{ ...pos, filter: 'drop-shadow(0 0 8px rgba(255,59,48,0.95))' }}
            />
          ))}
          {/* Vertical meltdown tags in the side margins */}
          <div className="absolute left-[16px] top-1/2 meso-signal-flicker" style={{ ...TAG_STYLE, transform: 'translateY(-50%) rotate(180deg)' }}>
            ⚠ SYSTEM_MELTDOWN ⚠
          </div>
          <div className="absolute right-[16px] top-1/2 meso-signal-flicker" style={{ ...TAG_STYLE, transform: 'translateY(-50%)' }}>
            ⚠ SYSTEM_MELTDOWN ⚠
          </div>
        </div>
      )}

      {/* ESCALATION RGB-SPLIT FLASH: above everything in the arena for ~0.4 sim-s, hollow centre */}
      <div
        ref={chromaRef}
        className="fixed inset-0 z-[66] pointer-events-none select-none overflow-hidden"
        style={{ display: 'none', opacity: 0 }}
        aria-hidden="true"
        data-testid="chroma-flash"
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 78% 74% at 50% 52%, transparent 0%, transparent 44%, rgba(255,59,48,0.22) 70%, rgba(255,40,20,0.55) 100%)',
          }}
        />
        {/* Channel-split edge fringes: red shifted one way, cyan the other */}
        <div
          className="absolute inset-0"
          style={{
            mixBlendMode: 'screen',
            boxShadow:
              'inset 10px 0 0 rgba(255,30,20,0.6), inset -10px 0 0 rgba(0,240,255,0.5), inset 0 6px 0 rgba(255,30,20,0.45), inset 0 -6px 0 rgba(0,240,255,0.4)',
          }}
        />
        {/* Torn scan bars */}
        <div className="absolute inset-x-0 h-[3px]" style={{ top: '23%', left: '-2%', background: 'rgba(255,40,30,0.7)', mixBlendMode: 'screen' }} />
        <div className="absolute inset-x-0 h-[2px]" style={{ top: '23.6%', left: '2%', background: 'rgba(0,240,255,0.6)', mixBlendMode: 'screen' }} />
        <div className="absolute inset-x-0 h-[6px]" style={{ top: '71%', left: '3%', background: 'rgba(255,40,30,0.45)', mixBlendMode: 'screen' }} />
        <div className="absolute inset-x-0 h-[2px]" style={{ top: '71.8%', left: '-3%', background: 'rgba(0,240,255,0.55)', mixBlendMode: 'screen' }} />
      </div>
    </>
  );
};

BossClimaxOverlay.displayName = 'BossClimaxOverlay';
