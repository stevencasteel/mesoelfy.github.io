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

  let mainColor = "text-primary-green";
  let statusText = "SECURE";
  
  if (isGameOver) {
      mainColor = "text-critical-red";
      statusText = "SYSTEM_FAILURE";
  } else if (isHijacked) {
      mainColor = "text-[#FF4D6D]";
      statusText = "HIJACKED";
  } else if (isDestroyed) {
      if (isInteracting) {
          mainColor = "text-latent-purple-light";
          statusText = "REBOOTING...";
      } else {
          mainColor = "text-critical-red";
          statusText = "OFFLINE";
      }
  } else if (isOverclocked) {
      mainColor = "text-[#FFD700]";
      statusText = "OVERCLOCK";
  } else if (isInteracting && isDamaged) {
      mainColor = "text-service-pink";
      statusText = "HEALING...";
  } else if (isDamaged) {
      mainColor = "text-alert-yellow"; 
      statusText = "ATTENTION_REQ";
  } else if (!showOptimal) {
      mainColor = "text-primary-green-dim";
      statusText = "ONLINE";
  }

  return (
    <div className={clsx(
        "relative flex flex-col border-b transition-colors duration-300 shrink-0 z-10",
        isGameOver ? "bg-critical-red/10 border-critical-red/50" :
        isHijacked ? "bg-[#FF003C]/15 border-[#FF003C]/70" :
        isDestroyed ? (isInteracting ? "bg-latent-purple/10 border-latent-purple/50" : "bg-critical-red/10 border-critical-red/50") :
        isOverclocked ? "bg-gradient-to-r from-[#FFD700]/15 via-[#78F654]/10 to-[#FFD700]/15 border-[#FFD700]/70" :
        (isInteracting && isDamaged) ? "bg-service-pink/10 border-service-pink/50" :
        isDamaged ? "bg-alert-yellow/10 border-alert-yellow/30" : 
        "bg-primary-green/5 border-primary-green-dim/30"
    )}>
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 h-8 min-w-0">
            <div className="flex items-baseline gap-2 min-w-0">
                <span className={clsx("text-sm md:text-base font-header font-bold uppercase tracking-wider drop-shadow-md transition-colors duration-300 truncate", mainColor)}>
                    {title}
                </span>
                <span className={clsx("text-[8px] font-mono tracking-widest opacity-80 shrink-0", mainColor)}>[{statusText}]</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
                {!isGameOver && isHijacked && (
                    <span
                        role="status"
                        className="inline-flex items-center px-2 py-0.5 rounded-sm bg-[#33000D] border border-[#FF003C] text-[#FFE8EC] text-[9px] font-mono font-extrabold tracking-wider uppercase animate-pulse whitespace-nowrap shadow-[0_0_12px_rgba(255,0,60,0.75)]"
                    >
                        HIJACKED // DRAIN
                    </span>
                )}

                {!isGameOver && !isHijacked && !isDestroyed && isOverclocked && (
                    <span
                        role="status"
                        title={buffMeta ? `Overclock active: ${buffMeta.overclockLabel}` : 'Overclock active'}
                        className="inline-flex items-center px-2 py-0.5 rounded-sm bg-gradient-to-r from-[#2A2000] via-[#072B30] to-[#2A2000] border border-[#FFD700] text-[#FFF4B8] text-[9px] font-mono font-extrabold tracking-wider uppercase whitespace-nowrap shadow-[0_0_12px_rgba(255,215,0,0.6),0_0_8px_rgba(0,240,255,0.4)]"
                    >
                        <span className="text-[#00F0FF] mr-1">⚡</span>OVERCLOCKED
                    </span>
                )}

                {!isGameOver && !isHijacked && !isDestroyed && !isOverclocked && buffMeta && (
                    <span
                        title={`Online Passive Bonus: ${buffMeta.passiveTag} | Full Repair Overclock: ${buffMeta.overclockLabel}`}
                        className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-sm bg-black/80 border border-primary-green/40 text-[#9BF981] text-[9px] font-mono font-semibold tracking-wider uppercase whitespace-nowrap"
                    >
                        BUFF: {buffMeta.passiveTag}
                    </span>
                )}

                <div className="w-5 h-5 flex items-center justify-center shrink-0">
                    <AnimatePresence mode="wait">
                        {isGameOver ? (
                            <motion.div key="gameover" initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} className="text-critical-red drop-shadow-[0_0_8px_currentColor]"><Skull size={16} /></motion.div>
                        ) : isHijacked ? (
                            <motion.div key="hijacked" initial={{ scale: 0 }} animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 0.7, repeat: Infinity }} className="text-[#FF4D6D] drop-shadow-[0_0_8px_#FF003C]"><AlertTriangle size={15} /></motion.div>
                        ) : isDestroyed ? (
                            isInteracting ? (
                                <motion.div key="rebooting" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 bg-latent-purple rounded-full flex items-center justify-center shadow-[0_0_10px_currentColor]">
                                    <motion.div animate={{ rotate: 360, opacity: [0.6, 1, 0.6] }} transition={{ duration: 0.5, repeat: Infinity }}><Zap size={10} className="text-black fill-current" /></motion.div>
                                </motion.div>
                            ) : (
                                <motion.div key="destroyed" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 border border-latent-purple rounded-full flex items-center justify-center opacity-80"><Power size={10} className="text-latent-purple" /></motion.div>
                            )
                        ) : isOverclocked ? (
                            <motion.div key="overclocked" initial={{ scale: 0 }} animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 0.9, repeat: Infinity }} className="w-4 h-4 bg-[#FFD700] rounded-full flex items-center justify-center shadow-[0_0_10px_#FFD700]">
                                <Zap size={10} className="text-black fill-current" />
                            </motion.div>
                        ) : isInteracting && isDamaged ? (
                            <motion.div key="healing" initial={{ scale: 0 }} animate={{ scale: 1 }} className="w-4 h-4 bg-service-pink rounded-full flex items-center justify-center shadow-[0_0_10px_currentColor]">
                                <motion.div animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: "linear" }}><RefreshCw size={10} className="text-black" /></motion.div>
                            </motion.div>
                        ) : isDamaged ? (
                            <motion.div key="damaged" initial={{ opacity: 1, scale: 1 }} animate={{ x: [-2, 2, -2, 2, -2, 2, 0, 0, 0, 0, 0, 0, 0], filter: ['drop-shadow(0 0 0px rgba(234,231,71,0))', 'drop-shadow(0 0 8px rgba(234,231,71,1))', 'drop-shadow(0 0 0px rgba(234,231,71,0))'] }} transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }} className="text-alert-yellow"><AlertTriangle size={16} /></motion.div>
                        ) : showOptimal ? (
                            <motion.div key="optimal" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0, opacity: 0 }} className="w-4 h-4 bg-primary-green rounded-full flex items-center justify-center shadow-[0_0_5px_currentColor]"><Check size={10} className="text-black stroke-[3px]" /></motion.div>
                        ) : null}
                    </AnimatePresence>
                </div>
            </div>
        </div>
        {!isGameOver && (
            <div className="w-full h-1 bg-black/50 relative overflow-hidden">
                <div 
                    ref={barRef}
                    className={clsx(
                        "h-full transition-all duration-300 ease-out",
                        isHijacked ? "bg-[#FF003C] animate-pulse shadow-[0_0_10px_#FF003C]" :
                        (isDestroyed && isInteracting) ? "bg-latent-purple shadow-[0_0_10px_#9E4EA5]" :
                        (isDestroyed && health > 0) ? "bg-latent-purple opacity-60" : 
                        isDestroyed ? "bg-transparent" : 
                        isOverclocked ? "bg-gradient-to-r from-[#FFD700] to-[#78F654] shadow-[0_0_10px_#FFD700]" :
                        (isInteracting && isDamaged) ? "bg-service-pink" :
                        isDamaged ? "bg-alert-yellow" : 
                        "bg-primary-green"
                    )}
                />
            </div>
        )}
    </div>
  );
};
