'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { AlertTriangle, Check, ChevronsDown, Power, RefreshCw, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { StreamKey } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { PanelId } from '@/engine/config/PanelConfig';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { HUD_COLORS, PANEL_CRITICAL_PCT, PANEL_SECURE_PCT, floorPct } from '@/ui/config/HudColors';

/** Panel health is a 0..100 pool (createUISlice MAX_PANEL_HEALTH). */
const PANEL_MAX_HEALTH = 100;

type PipState = 'secure' | 'damaged' | 'critical' | 'offline' | 'hijacked' | 'overclocked' | 'repair';

interface PipDef {
  id: PanelId;
  /** Compact tag shown in the strip. */
  tag: string;
  /** Full panel title (tooltip / screen readers). */
  name: string;
  upper: string;
}

const PIPS: readonly PipDef[] = [
  { id: PanelId.IDENTITY, tag: 'IDN', name: 'IDENTITY_CORE', upper: 'IDENTITY' },
  { id: PanelId.SOCIAL, tag: 'SOC', name: 'SOCIAL_UPLINK', upper: 'SOCIAL' },
  { id: PanelId.FEED, tag: 'LOG', name: 'LATEST_LOGS', upper: 'FEED' },
  { id: PanelId.ART, tag: 'ART', name: 'ART_DB', upper: 'ART' },
  { id: PanelId.VIDEO, tag: 'HOLO', name: 'HOLO_COMM', upper: 'VIDEO' },
];

interface PipStyle {
  label: string;
  icon: LucideIcon;
  /** Pip text / icon colour */
  fg: string;
  bg: string;
  border: string;
  /** Health bar colour */
  bar: string;
  glow?: string;
  /** Dark text on a solid fill (overclock) skips the legibility text-shadow. */
  solid?: boolean;
  /** Extra background layer (hijack hazard stripes). */
  pattern?: string;
}

/**
 * Round 4 colour grammar (contract 4, shared with the panel frames / chips / feed):
 * - OVERCLOCK = bright green-white #C8FF9E + ⚡ + animated sweep (no gold anywhere)
 * - HIJACK    = amber-orange #FF9F1A + diagonal hazard stripes
 * - secure green · damaged = light damage coral · critical / offline = red · player repair = cyan
 * Never yellow (the mitosis enemy's body) and never pink / magenta (enemy bullets).
 */
const OVERCLOCK = HUD_COLORS.OVERCLOCK; // #C8FF9E
const HIJACK = HUD_COLORS.HIJACK; // #FF9F1A
const HIJACK_LIGHT = '#FFD3A0';
const HAZARD_STRIPES = `repeating-linear-gradient(-45deg, rgba(255,159,26,0.42) 0 3px, rgba(10,5,0,0.92) 3px 6px)`;

const PIP_STYLES: Record<PipState, PipStyle> = {
  secure: {
    label: 'SECURE',
    icon: Check,
    fg: '#9DF57F',
    bg: 'rgba(4,10,4,0.88)',
    border: 'rgba(120,246,84,0.5)',
    bar: HUD_COLORS.SECURE,
  },
  damaged: {
    label: 'DAMAGED',
    icon: AlertTriangle,
    fg: '#FFB4A8',
    bg: 'rgba(30,8,6,0.9)',
    border: 'rgba(255,127,110,0.8)',
    bar: HUD_COLORS.DAMAGED,
  },
  critical: {
    label: 'CRITICAL',
    icon: AlertTriangle,
    fg: '#FF8A80',
    bg: 'rgba(60,8,5,0.92)',
    border: HUD_COLORS.CRITICAL,
    bar: HUD_COLORS.CRITICAL,
    glow: '0 0 8px rgba(255,59,48,0.6)',
  },
  offline: {
    label: 'OFFLINE',
    icon: Power,
    fg: '#FFE3E0',
    bg: '#2A0705',
    border: HUD_COLORS.CRITICAL,
    bar: HUD_COLORS.CRITICAL,
    glow: '0 0 10px rgba(255,59,48,0.7)',
  },
  hijacked: {
    label: 'HIJACKED // DRAINING',
    icon: ChevronsDown,
    fg: HIJACK_LIGHT,
    bg: '#140A00',
    border: HIJACK,
    bar: HIJACK,
    glow: '0 0 9px rgba(255,159,26,0.6)',
    pattern: HAZARD_STRIPES,
  },
  overclocked: {
    label: 'OVERCLOCKED',
    icon: Zap,
    fg: '#000000',
    bg: OVERCLOCK,
    border: '#F2FFE8',
    bar: '#F2FFE8',
    glow: '0 0 10px rgba(200,255,158,0.75)',
    solid: true,
  },
  repair: {
    label: 'REPAIRING',
    icon: RefreshCw,
    fg: HUD_COLORS.REPAIR_LIGHT,
    bg: 'rgba(0,30,34,0.9)',
    border: HUD_COLORS.REPAIR,
    bar: HUD_COLORS.REPAIR,
  },
};

/** Same precedence as the panel title bars: hijacked > offline/rebooting > overclocked > repair > critical > damaged > secure. */
const resolveState = (pct: number, dead: boolean, hijacked: boolean, overclocked: boolean, interacting: boolean): PipState => {
  if (hijacked) return 'hijacked';
  if (dead) return interacting ? 'repair' : 'offline';
  if (overclocked) return 'overclocked';
  if (interacting && pct < 100) return 'repair';
  if (pct < PANEL_CRITICAL_PCT) return 'critical';
  if (pct < PANEL_SECURE_PCT) return 'damaged';
  return 'secure';
};

/** Value column: health % (floored), or a short word where a number would mislead. */
const valueText = (state: PipState, pct: number): string => {
  if (state === 'offline') return 'OFF';
  if (state === 'overclocked') return 'OVC';
  return String(pct);
};

const PanelPip = memo(({ def }: { def: PipDef }) => {
  const interacting = useGameStore((s) => s.interactionTarget === def.id);
  const [state, setState] = useState<PipState>('secure');
  const stateRef = useRef<PipState>('secure');

  const valueRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const healthRef = useRef(PANEL_MAX_HEALTH);
  const deadRef = useRef(false);
  const hijackRef = useRef(false);
  const overclockRef = useRef(false);
  const interactingRef = useRef(interacting);

  // Hot path (health ticks): text + bar are written straight to the DOM; React only re-renders
  // this one pip when its state bucket flips.
  const paint = useCallback(() => {
    const pct = floorPct(healthRef.current, PANEL_MAX_HEALTH);
    const next = resolveState(pct, deadRef.current, hijackRef.current, overclockRef.current, interactingRef.current);
    if (valueRef.current) valueRef.current.textContent = valueText(next, pct);
    if (barRef.current) barRef.current.style.transform = `scaleX(${deadRef.current && next === 'offline' ? 1 : pct / 100})`;
    if (stateRef.current !== next) {
      stateRef.current = next;
      setState(next);
    }
  }, []);

  useGameStream(`PANEL_HEALTH_${def.upper}` as StreamKey, (v) => {
    healthRef.current = v;
    paint();
  });
  useGameStream(`PANEL_DEAD_${def.upper}` as StreamKey, (v) => {
    deadRef.current = v > 0;
    paint();
  });
  useGameStream(`PANEL_HIJACKED_${def.upper}` as StreamKey, (v) => {
    hijackRef.current = v > 0;
    paint();
  });
  useGameStream(`PANEL_OVERCLOCK_${def.upper}` as StreamKey, (v) => {
    overclockRef.current = v > 0;
    paint();
  });

  // Interaction target comes from the store: repaint once when it flips.
  useEffect(() => {
    if (interactingRef.current === interacting) return;
    interactingRef.current = interacting;
    paint();
  }, [interacting, paint]);

  const s = PIP_STYLES[state];
  const Icon = s.icon;
  const blink = state === 'offline';
  const isOverclock = state === 'overclocked';
  const isHijack = state === 'hijacked';

  return (
    <div
      role="status"
      aria-label={`${def.name}: ${s.label}`}
      title={`${def.name} — ${s.label}`}
      data-panel-state={state}
      className="relative flex items-center gap-[3px] h-[22px] pl-[5px] pr-[6px] rounded-[2px] border overflow-hidden font-tech font-bold leading-none whitespace-nowrap select-none transition-colors duration-150"
      style={{ color: s.fg, background: s.bg, borderColor: s.border, boxShadow: s.glow }}
    >
      {/* HIJACK: diagonal hazard stripes behind a dark text plate (amber-orange, never yellow) */}
      {isHijack && <span aria-hidden="true" className="absolute inset-0 pointer-events-none" style={{ backgroundImage: s.pattern }} />}
      {/* OVERCLOCK: animated light sweep across the green-white fill (static under reduced motion) */}
      {isOverclock && (
        <span aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
          <span
            className="absolute inset-y-0 left-0 w-1/2 meso-overclock-sheen"
            style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.75) 50%, transparent)' }}
          />
        </span>
      )}
      {/* OFFLINE blink: a red alarm wash pulses behind the text, so the tag stays legible in any frame */}
      {blink && <span aria-hidden="true" className="absolute inset-0 bg-[#FF3B30]/50 meso-danger-pulse-fast pointer-events-none" />}
      <span
        className={clsx(
          'relative text-[11px] tracking-[0.04em]',
          !s.solid && 'meso-hud-text-shadow',
          isHijack && 'px-[2px] -mx-[2px] bg-[#140A00]/90'
        )}
      >
        {def.tag}
      </span>
      <Icon
        size={10}
        strokeWidth={3}
        aria-hidden="true"
        className={clsx('relative shrink-0', s.solid && 'fill-black', isHijack && 'meso-danger-pulse-fast')}
      />
      <span
        ref={valueRef}
        className={clsx(
          'relative min-w-[3ch] text-right text-[11px] tabular-nums',
          !s.solid && 'meso-hud-text-shadow',
          isHijack && 'px-[2px] -mr-[2px] bg-[#140A00]/90'
        )}
      >
        100
      </span>
      {/* Health bar: 2px rail along the bottom edge */}
      <span aria-hidden="true" className="absolute left-0 right-0 bottom-0 h-[2px] bg-black/70">
        <span
          ref={barRef}
          className="absolute inset-0 origin-left transition-transform duration-150 ease-out"
          style={{ background: s.bar, boxShadow: s.solid ? undefined : `0 0 4px ${s.bar}` }}
        />
      </span>
    </div>
  );
});
PanelPip.displayName = 'PanelPip';

/**
 * HUD-level copy of the five panel states (IDN / SOC / LOG / ART / HOLO) so "defend the panels"
 * stays readable when the panel title bars are covered by the boss, beams or bullets.
 * Each pip subscribes to its own GameStream keys and repaints itself; the HUD never re-renders.
 * Fits ~360x24 at 1600x900.
 */
export const PanelStatusStrip = () => (
  <div role="group" aria-label="Panel status" className="flex items-center gap-1 h-6 shrink-0">
    {PIPS.map((def) => (
      <PanelPip key={def.id} def={def} />
    ))}
  </div>
);
