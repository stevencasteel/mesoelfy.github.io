import { useLayoutEffect } from 'react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';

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
                <span ref={scoreRef} className="font-bold text-lg tabular-nums tracking-widest meso-hud-text-shadow">0000</span>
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
