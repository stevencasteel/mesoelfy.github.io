import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { Skull, Zap, Power, RefreshCw, AlertTriangle, Check } from 'lucide-react';
import { clsx } from 'clsx';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IPanelSystem } from '@/engine/interfaces';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';
import { PanelId } from '@/engine/config/PanelConfig';
import { PANEL_BUFF_META } from '@/engine/systems/PanelBuffSystem';
import { getPanelHealthTier } from '@/ui/config/HudColors';

interface IntelligentHeaderProps {
  title: string;
  health: number;
  maxHealth?: number; 
  isDestroyed: boolean;
  isGameOver: boolean;
  gameId?: string;
}

export const IntelligentHeader = ({ title, health, maxHealth = 100, isDestroyed, isGameOver, gameId }: IntelligentHeaderProps) => {
  const interactionTarget = useGameStore(state => state.interactionTarget);
  const isInteracting = gameId && interactionTarget === gameId;
  const isDamaged = !isDestroyed && health < maxHealth; 
  // One vocabulary, health-based: >=70% SECURE, 35-70% DAMAGED, <35% CRITICAL (floor %)
  const healthTier = getPanelHealthTier(health, maxHealth);
  const isTierDamaged = !isDestroyed && healthTier === 'damaged';
  const isTierCritical = !isDestroyed && healthTier === 'critical';
  const [showOptimal, setShowOptimal] = useState(false);
  const [isHijacked, setIsHijacked] = useState(false);
  const [isOverclocked, setIsOverclocked] = useState(false);
  
  const barRef = useRef<HTMLDivElement>(null);

  // Set initial width safely without binding it to React's render cycle
  useEffect(() => {
      if (barRef.current) {
          barRef.current.style.width = `${(health / maxHealth) * 100}%`;
      }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run once on mount

  // FAST PATH: Direct DOM Update for Width
  const streamKey: StreamKey = gameId
    ? (`PANEL_HEALTH_${gameId.toUpperCase()}` as StreamKey)
    : 'SYSTEM_INTEGRITY';

  useGameStream(streamKey, (val) => {
    if (!gameId || !barRef.current) return;
    const percent = Math.max(0, Math.min(100, (val / maxHealth) * 100));
    barRef.current.style.width = `${percent}%`;
  });

  const hijackKey: StreamKey = gameId
    ? (`PANEL_HIJACKED_${gameId.toUpperCase()}` as StreamKey)
    : 'PANEL_HIJACKED_IDENTITY';
  const overclockKey: StreamKey = gameId
    ? (`PANEL_OVERCLOCK_${gameId.toUpperCase()}` as StreamKey)
    : 'PANEL_OVERCLOCK_IDENTITY';

  useGameStream(hijackKey, (val) => {
    if (!gameId) return;
    const next = val > 0;
    setIsHijacked((prev) => (prev === next ? prev : next));
  });

  useGameStream(overclockKey, (val) => {
    if (!gameId) return;
    const next = val > 0;
    setIsOverclocked((prev) => (prev === next ? prev : next));
  });

  const wasDamagedRef = useRef(health < maxHealth);

  // SLOW PATH: Status Logic & Audio Triggers
  useEffect(() => {
    if (health < maxHealth) {
      wasDamagedRef.current = true;
      return;
    }
    if (health >= maxHealth && wasDamagedRef.current) {
      wasDamagedRef.current = false;

      let pan = 0;
      if (gameId) {
          try {
              const panels = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
              const rect = panels.getPanelRect(gameId as PanelId);
              if (rect) {
                  const halfWidth = ViewportHelper.viewport.width / 2;
                  if (halfWidth > 0) {
                      pan = Math.max(-1, Math.min(1, rect.x / halfWidth));
                  }
              }
          } catch {}
      }

      AudioSystem.playSound('ui_optimal', pan);
      const showTimer = setTimeout(() => setShowOptimal(true), 0);
      const hideTimer = setTimeout(() => setShowOptimal(false), 1500);
      return () => {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
      };
    }
  }, [health, maxHealth, gameId]);

  const buffMeta = gameId ? PANEL_BUFF_META[gameId as PanelId] : undefined;

  // Precedence: failure > hijacked > offline/rebooting > OVERCLOCKED > healing > critical > damaged > secure.
  // Overclock always wins over [HEALING...] so a gold panel can never read as "being repaired".
  // Colour grammar: hijack = amber, overclock = gold, damage/critical = red, player repair = cyan.
  let mainColor = "text-primary-green-light";
  let statusText = "SECURE";
  
  if (isGameOver) {
      mainColor = "text-critical-red";
      statusText = "SYSTEM_FAILURE";
  } else if (isHijacked) {
      mainColor = "text-[#FFB000]";
      statusText = "HIJACKED";
  } else if (isDestroyed) {
      if (isInteracting) {
          mainColor = "text-[#7FF8FF]";
          statusText = "REBOOTING...";
      } else {
          mainColor = "text-critical-red";
          statusText = "OFFLINE";
      }
  } else if (isOverclocked) {
      mainColor = "text-[#FFD700]";
      statusText = "OVERCLOCKED";
  } else if (isInteracting && isDamaged) {
      mainColor = "text-[#7FF8FF]";
      statusText = "HEALING...";
  } else if (isTierCritical) {
      mainColor = "text-critical-red";
      statusText = "CRITICAL";
  } else if (isTierDamaged) {
      mainColor = "text-alert-yellow"; 
      statusText = "DAMAGED";
  }

  return (
    <div className={clsx(
        // z-[45]: title bar sits above the panel's hijack/overclock glow layers (z-40) so its text
        // keeps full contrast; hazard stripes / corner brackets (z-50) still frame it.
        "meso-panel-header relative flex flex-col border-b transition-colors duration-300 shrink-0 z-[45]",
        isGameOver ? "bg-[#1A0503] border-critical-red/50" :
        isHijacked ? "bg-[#241800] border-[#FFB000]/70" :
        isDestroyed ? (isInteracting ? "bg-[#03171A] border-[#00F0FF]/50" : "bg-[#1A0503] border-critical-red/50") :
        isOverclocked ? "bg-gradient-to-r from-[#3D3000] via-[#1F1A00] to-[#3D3000] border-[#FFD700]" :
        (isInteracting && isDamaged) ? "bg-[#03171A] border-[#00F0FF]/45" :
        isTierCritical ? "bg-[#1A0503] border-critical-red/50" :
        isTierDamaged ? "bg-[#151405] border-alert-yellow/40" : 
        "bg-[#060C05] border-primary-green-dim/30"
    )}>
        {isOverclocked && !isGameOver && !isHijacked && !isDestroyed && (
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
                <div
                    className="absolute inset-y-0 left-0 w-1/4 meso-overclock-sheen"
                    style={{ background: 'linear-gradient(90deg, transparent, rgba(255,240,170,0.35) 50%, transparent)' }}
                />
            </div>
        )}
        <div className="relative flex items-center justify-between gap-2 px-3 h-9 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
                <span className={clsx("meso-panel-title text-base md:text-[18px] leading-none font-header font-bold uppercase tracking-wider meso-hud-text-shadow transition-colors duration-300 truncate", mainColor)}>
                    {title}
                </span>
                <span className={clsx("meso-panel-title text-[14px] leading-none font-tech font-bold tracking-[0.04em] shrink-0 meso-hud-text-shadow", mainColor)}>[{statusText}]</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
                {!isGameOver && isHijacked && (
                    <span
                        role="status"
                        className="inline-flex items-center px-2 py-[3px] rounded-sm bg-[#FFB000] border border-[#FFE08A] text-black text-[13px] leading-none font-tech font-extrabold tracking-wide uppercase whitespace-nowrap shadow-[0_0_14px_rgba(255,176,0,0.85)]"
                    >
                        ⚠ DRAINING
                    </span>
                )}

                {!isGameOver && !isHijacked && !isDestroyed && isOverclocked && (
                    <span
                        role="status"
                        title={buffMeta ? `Overclock active: ${buffMeta.overclockLabel}` : 'Overclock active'}
                        className="inline-flex items-center gap-1 px-2 py-[3px] rounded-sm bg-[#FFD700] border border-[#FFF2A8] text-black text-[13px] leading-none font-tech font-extrabold tracking-wide uppercase whitespace-nowrap shadow-[0_0_14px_rgba(255,215,0,0.85)]"
                    >
                        <Zap size={12} className="fill-black shrink-0" aria-hidden="true" />
                        {buffMeta ? buffMeta.overclockLabel : 'OVERCLOCKED'}
                    </span>
                )}

                {!isGameOver && !isHijacked && !isDestroyed && !isOverclocked && buffMeta && (
                    // Positive passive bonus: an "up" badge, never a "BUFF -25%" that reads like a debuff
                    <span
                        title={`Online passive bonus: ${buffMeta.passiveTag} | Full repair overclock: ${buffMeta.overclockLabel}`}
                        aria-label={`Passive bonus ${buffMeta.passiveTag}`}
                        className="hidden sm:inline-flex items-center gap-1 pl-1 pr-1.5 py-[3px] rounded-sm bg-[#0B1F06]/95 border border-primary-green-light/60 text-[#CFFFBE] text-[13px] leading-none font-tech font-bold uppercase whitespace-nowrap shadow-[0_0_8px_rgba(120,246,84,0.25)]"
                    >
                        <span aria-hidden="true" className="inline-flex items-center justify-center w-[13px] h-[13px] rounded-[2px] bg-primary-green-light text-black text-[9px] leading-none">▲</span>
                        {buffMeta.passiveTag}
                    </span>
                )}

                <div className="w-5 h-5 flex items-center justify-center shrink-0">
                    <AnimatePresence mode="wait">
                        {isGameOver ? (
                            <motion.div key="gameover" initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} className="text-critical-red drop-shadow-[0_0_8px_currentColor]"><Skull size={16} /></motion.div>
                        ) : isHijacked ? (
                            <motion.div key="hijacked" initial={{ scale: 0 }} animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 0.7, repeat: Infinity }} className="text-[#FFB000] drop-shadow-[0_0_8px_#FFB000]"><AlertTriangle size={15} /></motion.div>
                        ) : isDestroyed ? (
                            isInteracting ? (
                                <motion.div key="rebooting" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 bg-[#00F0FF] rounded-full flex items-center justify-center shadow-[0_0_10px_#00F0FF]">
                                    <motion.div animate={{ rotate: 360, opacity: [0.6, 1, 0.6] }} transition={{ duration: 0.5, repeat: Infinity }}><Zap size={10} className="text-black fill-current" /></motion.div>
                                </motion.div>
                            ) : (
                                <motion.div key="destroyed" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 border border-critical-red rounded-full flex items-center justify-center opacity-90"><Power size={10} className="text-critical-red" /></motion.div>
                            )
                        ) : isOverclocked ? (
                            <motion.div key="overclocked" initial={{ scale: 0 }} animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 0.9, repeat: Infinity }} className="w-4 h-4 bg-[#FFD700] rounded-full flex items-center justify-center shadow-[0_0_10px_#FFD700]">
                                <Zap size={10} className="text-black fill-current" />
                            </motion.div>
                        ) : isInteracting && isDamaged ? (
                            <motion.div key="healing" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 bg-[#00F0FF] rounded-full flex items-center justify-center shadow-[0_0_10px_#00F0FF]">
                                <motion.div animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: "linear" }}><RefreshCw size={10} className="text-black" /></motion.div>
                            </motion.div>
                        ) : isTierCritical ? (
                            <motion.div key="critical" initial={{ scale: 0 }} animate={{ scale: [1, 1.2, 1] }} transition={{ duration: 0.55, repeat: Infinity }} className="text-critical-red drop-shadow-[0_0_8px_#FF3B30]"><AlertTriangle size={16} /></motion.div>
                        ) : isTierDamaged ? (
                            <motion.div key="damaged" initial={{ opacity: 1, scale: 1 }} animate={{ x: [-2, 2, -2, 2, -2, 2, 0, 0, 0, 0, 0, 0, 0], filter: ['drop-shadow(0 0 0px rgba(234,231,71,0))', 'drop-shadow(0 0 8px rgba(234,231,71,1))', 'drop-shadow(0 0 0px rgba(234,231,71,0))'] }} transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }} className="text-alert-yellow"><AlertTriangle size={16} /></motion.div>
                        ) : showOptimal ? (
                            <motion.div key="optimal" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0, opacity: 0 }} className="w-4 h-4 bg-primary-green rounded-full flex items-center justify-center shadow-[0_0_5px_currentColor]"><Check size={10} className="text-black stroke-[3px]" /></motion.div>
                        ) : null}
                    </AnimatePresence>
                </div>
            </div>
        </div>
        {!isGameOver && (
            <div className="w-full h-[5px] bg-black/70 relative overflow-hidden">
                <div 
                    ref={barRef}
                    className={clsx(
                        "h-full transition-[width] duration-150 ease-out",
                        isHijacked ? "bg-[#FFB000] animate-pulse shadow-[0_0_10px_#FFB000]" :
                        (isDestroyed && isInteracting) ? "bg-[#00F0FF] shadow-[0_0_10px_#00F0FF]" :
                        (isDestroyed && health > 0) ? "bg-[#00C8E0] opacity-60" : 
                        isDestroyed ? "bg-transparent" : 
                        isOverclocked ? "bg-gradient-to-r from-[#FFD700] via-[#FFF2A8] to-[#FFD700] shadow-[0_0_10px_#FFD700]" :
                        (isInteracting && isDamaged) ? "bg-[#00F0FF]" :
                        isTierCritical ? "bg-critical-red shadow-[0_0_8px_#FF3B30]" :
                        isTierDamaged ? "bg-alert-yellow" : 
                        "bg-primary-green"
                    )}
                />
            </div>
        )}
    </div>
  );
};
