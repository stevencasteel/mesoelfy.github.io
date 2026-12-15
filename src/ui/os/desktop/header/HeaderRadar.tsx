import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { SimBeat, SimBeatTask, getSimTime, prefersReducedMotion } from '@/ui/hooks/useSimClock';

/**
 * A pop shows the points earned inside ONE short window of game time (sim seconds), then fades and
 * re-baselines: under continuous fire it reads "+N in the last ~1.5s", never a running total that
 * silently spans stages. A stage change resets it.
 */
const POP_WINDOW_S = 1.5;
const POP_FADE_S = 0.45;

/**
 * "+N" score pop beside THREAT_NEUTRALIZED. Timed in game seconds and written straight to the
 * DOM (no React renders while it animates).
 */
const ScoreGainPop = memo(() => {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let last = GameStream.get('SCORE');
    let pending = 0;
    /** Sim time the current window opened (-1 = no window). */
    let winT0 = -1;
    /** Sim time of the latest gain (drives the punch). */
    let tGain = -1;
    const reduced = prefersReducedMotion();

    const reset = () => {
      pending = 0;
      winT0 = -1;
      tGain = -1;
      if (ref.current) ref.current.style.opacity = '0';
    };

    const task: SimBeatTask = (now) => {
      const el = ref.current;
      if (!el || winT0 < 0) return false;
      const t = now - winT0;
      if (t < 0 || t >= POP_WINDOW_S + POP_FADE_S) {
        reset();
        return false;
      }
      const fade = t <= POP_WINDOW_S ? 1 : 1 - (t - POP_WINDOW_S) / POP_FADE_S;
      el.style.opacity = fade.toFixed(3);
      if (!reduced) {
        const tg = now - tGain;
        const punch = tg >= 0 ? Math.max(0, 1 - tg / 0.16) : 0;
        el.style.transform = `translateY(${(-1 - 5 * (1 - fade)).toFixed(1)}px) scale(${(1 + 0.25 * punch).toFixed(3)})`;
      }
      return true;
    };

    const unsubScore = GameStream.subscribe('SCORE', (v) => {
      const delta = v - last;
      last = v;
      if (!(delta > 0)) {
        if (delta < 0) reset();
        return;
      }
      const now = getSimTime();
      // A gain after the window closed opens a fresh window with a fresh baseline
      if (winT0 < 0 || now < winT0 || now - winT0 >= POP_WINDOW_S) {
        winT0 = now;
        pending = 0;
      }
      pending += delta;
      tGain = now;
      if (ref.current) {
        ref.current.textContent = `+${Math.floor(pending)}`;
        ref.current.style.opacity = '1';
      }
      SimBeat.start(task);
    });

    // New stage: the pop never carries points across a stage / boss transition
    const unsubStage = GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, () => {
      last = GameStream.get('SCORE');
      reset();
    });

    return () => {
      unsubScore();
      unsubStage();
      SimBeat.stop(task);
    };
  }, []);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="inline-block origin-left font-header font-black text-[13px] leading-none tabular-nums text-white whitespace-nowrap"
      style={{ opacity: 0, textShadow: '0 0 8px rgba(0,240,255,0.75), 0 1px 2px #000' }}
    />
  );
});
ScoreGainPop.displayName = 'ScoreGainPop';

const Radar = ({ active, panic, color }: { active: boolean, panic: boolean, color: string }) => (
  <div className={`relative w-8 h-8 rounded-full border border-current flex items-center justify-center overflow-hidden bg-black/50 ${color}`}>
    <div className="absolute inset-0 border-current opacity-20" style={{ backgroundImage: 'radial-gradient(circle, currentColor 1px, transparent 1px)', backgroundSize: '8px 8px' }} />
    <div className="absolute w-full h-[1px] bg-current opacity-40" />
    <div className="absolute h-full w-[1px] bg-current opacity-40" />
    <motion.div
      className="absolute inset-0 origin-bottom-right opacity-40"
      style={{ background: 'conic-gradient(from 0deg, transparent 270deg, currentColor 360deg)' }}
      animate={{ rotate: 360 }}
      transition={{ repeat: Infinity, ease: "linear", duration: panic ? 1.0 : 4.0 }}
    />
    <div className={`w-1 h-1 rounded-full bg-current ${active ? 'animate-pulse' : ''}`} />
  </div>
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HeaderRadar = ({ isZenMode, isCritical, isWarning, isPlaying, statusColor, borderColor, slowTransition, scoreRef, integrityRef }: any) => {
    // Paint current engine values on mount (stream subscriptions keep them exact afterwards).
    useLayoutEffect(() => {
        if (scoreRef?.current) {
            scoreRef.current.textContent = Math.floor(GameStream.get('SCORE')).toString().padStart(4, '0');
        }
        if (integrityRef?.current && !isZenMode) {
            const v = Math.max(0, Math.min(100, GameStream.get('SYSTEM_INTEGRITY')));
            integrityRef.current.textContent = `${Math.floor(v)}%`;
        }
    }, [scoreRef, integrityRef, isZenMode]);

    const integrityColor = isZenMode
        ? "text-purple-300"
        : isCritical
            ? "text-critical-red"
            : isWarning
                ? "text-damage-coral"
                : "text-primary-green-light";

    return (
        <div className={clsx("hidden md:flex items-center gap-4 font-tech pl-4 border-l", slowTransition, statusColor, borderColor)}>
            <Radar active={isPlaying} panic={!isZenMode && isCritical} color={statusColor} />
            <div className="flex flex-col leading-none gap-[3px]">
                <span className="text-[10px] font-semibold text-white/70 tracking-[0.14em]">{isZenMode ? "PEACE_PROTOCOL" : "THREAT_NEUTRALIZED"}</span>
                <div className="flex items-baseline gap-1.5">
                    <span ref={scoreRef} className="font-bold text-lg tabular-nums tracking-widest meso-hud-text-shadow">0000</span>
                    {!isZenMode && <ScoreGainPop />}
                </div>
            </div>
            <div className={clsx("hidden xl:flex flex-col leading-none gap-[3px] pl-4 border-l", borderColor)}>
                <span className="text-[10px] font-semibold text-white/70 tracking-[0.14em]">OS_INTEGRITY</span>
                {isZenMode ? (
                    <span className="font-bold text-lg tracking-widest text-purple-300">420%</span>
                ) : (
                    <span
                        ref={integrityRef}
                        className={clsx(
                            "font-bold text-lg tabular-nums tracking-widest meso-hud-text-shadow transition-colors duration-150",
                            integrityColor,
                            isCritical && "meso-danger-pulse-fast"
                        )}
                    >
                        100%
                    </span>
                )}
            </div>
        </div>
    );
};
