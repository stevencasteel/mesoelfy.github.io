import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';
import { SimBeat, SimBeatTask, getSimTime, prefersReducedMotion } from '@/ui/hooks/useSimClock';

/** Gains landing within this window (sim s) merge into one "+N" pop. */
const POP_MERGE_S = 0.9;
const POP_HOLD_S = 0.6;
const POP_FADE_S = 0.6;

/**
 * "+N" score pop beside THREAT_NEUTRALIZED. Timed in game seconds and written straight to the
 * DOM (no React renders while it animates).
 */
const ScoreGainPop = memo(() => {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let last = GameStream.get('SCORE');
    let pending = 0;
    let tLast = -1;
    const reduced = prefersReducedMotion();

    const hide = () => {
      if (ref.current) ref.current.style.opacity = '0';
    };

    const task: SimBeatTask = (now) => {
      const el = ref.current;
      if (!el) return false;
      const t = now - tLast;
      if (t < 0 || t >= POP_HOLD_S + POP_FADE_S) {
        el.style.opacity = '0';
        pending = 0;
        tLast = -1;
        return false;
      }
      const fade = t <= POP_HOLD_S ? 1 : 1 - (t - POP_HOLD_S) / POP_FADE_S;
      el.style.opacity = String(fade);
      if (!reduced) {
        const punch = Math.max(0, 1 - t / 0.16);
        el.style.transform = `translateY(${(-1 - 5 * (1 - fade)).toFixed(1)}px) scale(${(1 + 0.3 * punch).toFixed(3)})`;
      }
      return true;
    };

    const unsub = GameStream.subscribe('SCORE', (v) => {
      const delta = v - last;
      last = v;
      if (!(delta > 0)) {
        if (delta < 0) {
          pending = 0;
          tLast = -1;
          hide();
        }
        return;
      }
      const now = getSimTime();
      if (tLast < 0 || now < tLast || now - tLast > POP_MERGE_S) pending = 0;
      pending += delta;
      tLast = now;
      if (ref.current) ref.current.textContent = `+${Math.floor(pending)}`;
      SimBeat.start(task);
    });

    return () => {
      unsub();
      SimBeat.stop(task);
    };
  }, []);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="inline-block origin-left font-header font-black text-[13px] leading-none tabular-nums text-[#FFD700] whitespace-nowrap"
      style={{ opacity: 0, textShadow: '0 0 8px rgba(255,215,0,0.7), 0 1px 2px #000' }}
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
                ? "text-alert-yellow"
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
