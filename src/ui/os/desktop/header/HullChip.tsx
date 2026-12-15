'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { HeartPulse, Shield, Unplug } from 'lucide-react';
import { GameStream } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { SimBeat, SimBeatTask, getSimTime } from '@/ui/hooks/useSimClock';

/** Sector-climax "hull restored" glow (sim seconds). */
const RESTORE_GLOW_S = 1.6;

const SEGMENTS = 10;

/**
 * Hull readout that can never disagree with the segment bar: floor to one decimal (18.5 -> "18.5",
 * 19.99 -> "19.9", 20 -> "20"). A live hull never reads 0.
 */
const formatHull = (v: number): string => {
  if (!(v > 0)) return '0';
  const tenth = Math.max(0.1, Math.floor(v * 10 + 1e-6) / 10);
  return Number.isInteger(tenth) ? String(tenth) : tenth.toFixed(1);
};

type HullStatus = 'ok' | 'warn' | 'crit' | 'dead';

const STATUS_STYLE: Record<Exclude<HullStatus, 'dead'>, { fill: string; glow: string; text: string; border: string }> = {
  ok: { fill: '#BFFBFF', glow: 'rgba(0,240,255,0.85)', text: 'text-[#CFFCFF]', border: 'border-[#00F0FF]/60' },
  // No yellow UI: a damaged hull is the lighter coral of the damage red
  warn: { fill: '#FF7F6E', glow: 'rgba(255,127,110,0.8)', text: 'text-damage-coral', border: 'border-damage-coral/70' },
  crit: { fill: '#FF3B30', glow: 'rgba(255,59,48,0.9)', text: 'text-[#FF7A6E]', border: 'border-critical-red' },
};

/**
 * Player hull (HP) readout for the header combat HUD: a 10-segment bar + exact numeric value.
 * Segment fills and text are painted straight from the GameStream (no lerp), so the readout
 * always equals the engine value. On death it flips to a flashing SIGNAL_LOST + reboot %.
 */
export const HullChip = memo(() => {
  const fillRefs = useRef<(HTMLDivElement | null)[]>([]);
  const valueRef = useRef<HTMLSpanElement>(null);
  const rebootRef = useRef<HTMLSpanElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<HullStatus>('ok');

  // SECTOR CLIMAX: Core refills the hull before the boss — make the refill visible on the chip
  useEffect(() => {
    let t0 = -1;
    const task: SimBeatTask = (now) => {
      const el = restoreRef.current;
      const t = now - t0;
      if (!el || t0 < 0 || t < 0 || t >= RESTORE_GLOW_S) {
        if (el) el.style.opacity = '0';
        return false;
      }
      const k = 1 - t / RESTORE_GLOW_S;
      el.style.opacity = (k * k).toFixed(3);
      return true;
    };
    const unsub = GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, () => {
      t0 = getSimTime();
      SimBeat.start(task);
    });
    return () => {
      unsub();
      SimBeat.stop(task);
    };
  }, []);
  const [shielded, setShielded] = useState(false);

  useEffect(() => {
    let hp = GameStream.get('PLAYER_HEALTH');
    let max = GameStream.get('PLAYER_MAX_HEALTH');

    const paint = () => {
      const safeMax = max > 0 ? max : 1;
      const ratio = Math.max(0, Math.min(1, hp / safeMax));
      const scaled = ratio * SEGMENTS;
      for (let i = 0; i < SEGMENTS; i++) {
        const el = fillRefs.current[i];
        if (!el) continue;
        const f = Math.max(0, Math.min(1, scaled - i));
        el.style.transform = `scaleX(${f})`;
      }
      if (valueRef.current) {
        valueRef.current.textContent = `${formatHull(hp)}/${formatHull(safeMax)}`;
      }
      if (rootRef.current) rootRef.current.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      const next: HullStatus = hp <= 0 ? 'dead' : ratio <= 0.25 ? 'crit' : ratio <= 0.5 ? 'warn' : 'ok';
      setStatus((prev) => (prev === next ? prev : next));
    };

    const unsubs = [
      GameStream.subscribe('PLAYER_HEALTH', (v) => {
        hp = v;
        paint();
      }),
      GameStream.subscribe('PLAYER_MAX_HEALTH', (v) => {
        max = v;
        paint();
      }),
      GameStream.subscribe('PLAYER_REBOOT', (v) => {
        if (rebootRef.current) rebootRef.current.textContent = `${Math.floor(Math.max(0, Math.min(100, v)))}%`;
      }),
      // Post-hit i-frames (shared contract): show a shield while the hull is invulnerable
      GameStream.subscribe('PLAYER_INVULN', (v) => {
        const next = v > 0;
        setShielded((prev) => (prev === next ? prev : next));
      }),
    ];
    paint();
    return () => unsubs.forEach((u) => u());
  }, []);

  const isDead = status === 'dead';
  const style = STATUS_STYLE[isDead ? 'crit' : status];

  return (
    <div
      title={isDead ? 'Ship offline — hover the IDENTITY_CORE crystal to reboot' : 'Hull integrity (player HP)'}
      ref={rootRef}
      role="meter"
      aria-label="Player hull integrity"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={100}
      className={clsx(
        'relative flex items-center gap-1.5 h-7 px-2 rounded-sm border bg-black/80 font-tech text-[11px] font-bold tracking-wider whitespace-nowrap shrink-0 transition-colors duration-150',
        isDead ? 'border-critical-red bg-critical-red/20 shadow-[0_0_14px_rgba(255,59,48,0.6)]' : style.border,
        status === 'crit' && 'shadow-[0_0_12px_rgba(255,59,48,0.55)]'
      )}
    >
      <div
        ref={restoreRef}
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none rounded-sm border border-primary-green-light"
        style={{ opacity: 0, boxShadow: '0 0 16px rgba(120,246,84,0.85), inset 0 0 12px rgba(120,246,84,0.45)' }}
      />
      {isDead ? (
        <Unplug size={13} className="text-critical-red shrink-0 meso-danger-pulse-fast" aria-hidden="true" />
      ) : shielded ? (
        <Shield size={13} className="text-white fill-[#00F0FF]/50 shrink-0 drop-shadow-[0_0_6px_#00F0FF]" aria-hidden="true" />
      ) : (
        <HeartPulse size={13} className={clsx('shrink-0', style.text, status === 'crit' && 'meso-danger-pulse-fast')} aria-hidden="true" />
      )}
      <span className={clsx(isDead ? 'text-critical-red' : style.text)}>HULL</span>

      <div className="relative flex items-center gap-[2px]" aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <div key={i} className="relative w-[7px] h-[12px] bg-white/10 border border-white/10 overflow-hidden">
            <div
              ref={(el) => {
                fillRefs.current[i] = el;
              }}
              className="absolute inset-0 origin-left"
              style={{
                backgroundColor: style.fill,
                boxShadow: `0 0 6px ${style.glow}`,
                transform: 'scaleX(1)',
              }}
            />
          </div>
        ))}
        {isDead && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/85 text-critical-red text-[10px] tracking-[0.18em] meso-signal-flicker">
            SIGNAL_LOST
          </span>
        )}
      </div>

      <span
        ref={valueRef}
        className={clsx('tabular-nums min-w-[46px] text-right', isDead ? 'hidden' : style.text)}
      >
        0/0
      </span>
      <span className={clsx('tabular-nums text-[#7FF8FF]', isDead ? 'inline' : 'hidden')}>
        RBT <span ref={rebootRef}>0%</span>
      </span>
    </div>
  );
});

HullChip.displayName = 'HullChip';
