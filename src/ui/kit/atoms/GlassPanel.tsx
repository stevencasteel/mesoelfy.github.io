import { clsx } from 'clsx';
import { motion, AnimatePresence, useAnimation, MotionStyle } from 'framer-motion';
import { ReactNode, useEffect as useReactEffect, useState as useReactState, useRef as useReactRef } from 'react';
import { usePanelRegistry } from '@/ui/sim/hooks/usePanelRegistry';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { Skull } from 'lucide-react';
import { PanelSparks } from './PanelSparks';
import { useHeartbeat } from '@/ui/sim/hooks/useHeartbeat';
import { RebootOverlay } from '@/ui/kit/molecules/panel/RebootOverlay';
import { IntelligentHeader } from '@/ui/kit/molecules/panel/IntelligentHeader';
import { BreachOverlay } from '@/ui/kit/molecules/panel/BreachOverlay';
import { SafePanelContent } from './SafePanelContent';
import { DotGridBackground } from './DotGridBackground';
import { PanelId } from '@/engine/config/PanelConfig';
import { PALETTE } from '@/engine/config/Palette';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

const DEFAULT_MAX_HEALTH = 100;

const panelVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: "easeOut" } },
  shattered: (custom: number) => ({
    y: 350 + (custom * 50),
    opacity: 0.8,
    rotate: custom * 15,
    transition: { duration: 1.5, ease: "anticipate", delay: Math.abs(custom) * 0.1 }
  })
};

const pulseVariants = {
    heartbeat: {
        opacity: [0, 0.6, 0],
        scale: [1, 1.005, 1], 
        transition: { duration: 0.8, times: [0, 0.04, 1], ease: "easeOut" }
    }
};

const CircuitLockOverlay = () => (
    <motion.div 
        className="absolute inset-0 pointer-events-none z-[60] border-2 border-white/50 bg-primary-green/20 shadow-[inset_0_0_20px_#78F654]"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0] }}
        transition={{ duration: 0.6, ease: "easeOut" }}
    />
);

interface GlassPanelProps {
  children: ReactNode;
  className?: string;
  title?: string;
  gameId?: PanelId;
  maxHealth?: number; 
  transparent?: boolean; 
}

export const GlassPanel = ({ children, className, title, gameId, maxHealth = DEFAULT_MAX_HEALTH, transparent = false }: GlassPanelProps) => {
  const registryRef = usePanelRegistry(gameId ?? PanelId.IDENTITY);
  const visualRef = useReactRef<HTMLDivElement>(null);
  // Boolean selectors: panels only re-render when the threshold flips, not on every integrity tick.
  const isGameOver = useGameStore(state => Math.floor(state.systemIntegrity) <= 0);
  const isIntegrityCritical = useGameStore(state => state.systemIntegrity < 30);
  const isInteracting = useGameStore(state => !!(gameId && state.interactionTarget === gameId));
  const isCriticalGlobal = isIntegrityCritical && !isGameOver;
  const panelState = useGameStore((state) => gameId ? state.panels[gameId] : null);
  
  const health = panelState ? panelState.health : maxHealth;
  const isDestroyed = panelState ? panelState.isDestroyed : false;
  const healthPercent = Math.max(0, Math.min(100, (health / maxHealth) * 100));
  const isDamaged = !isDestroyed && health < maxHealth;

  const [isHijacked, setIsHijacked] = useReactState(false);
  const [isOverclocked, setIsOverclocked] = useReactState(false);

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

  const [showReboot, setShowReboot] = useReactState(false);
  const [showCircuitLock, setShowCircuitLock] = useReactState(false);
  const prevHealth = useReactRef(health);
  const shakeControls = useAnimation();
  const heartbeatControls = useHeartbeat(); 
  const randSeed = (title?.length || 5) % 2 === 0 ? 1 : -1;

  useReactEffect(() => {
      if (isGameOver) {
          shakeControls.start("shattered");
      } else {
          shakeControls.start("visible");
      }
  }, [isGameOver, shakeControls]);

  // "SYSTEM RESTORED" only after a genuine destroyed -> rebooted transition. The engine emits
  // PANEL_RESTORED exactly when PANEL_DEAD flips 1 -> 0 through repair; arena resets / new games
  // (resetUIState) silently clear the flag and must NOT celebrate.
  useReactEffect(() => {
    if (!gameId) return;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => {
      if (p.id !== gameId) return;
      if (useGameStore.getState().systemIntegrity <= 0) return;
      setShowReboot(true);
      if (hideTimer !== null) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        setShowReboot(false);
        hideTimer = null;
      }, 900);
    });
    return () => {
      unsub();
      if (hideTimer !== null) clearTimeout(hideTimer);
    };
  }, [gameId]);

  useReactEffect(() => {
      if (prevHealth.current < maxHealth && health >= maxHealth && !isDestroyed && !isGameOver) {
          const showTimer = setTimeout(() => setShowCircuitLock(true), 0);
          const hideTimer = setTimeout(() => setShowCircuitLock(false), 1200);
          prevHealth.current = health;
          return () => {
              clearTimeout(showTimer);
              clearTimeout(hideTimer);
          };
      }
      prevHealth.current = health;
  }, [health, maxHealth, isDestroyed, isGameOver]);

  const isCircuitLockActive = showCircuitLock && health >= maxHealth && !isDestroyed && !isGameOver;

  let borderWidth = "border";
  let borderColor = "border-primary-green-dim/30";
  let shadowStyle: MotionStyle = {};

  if (isHijacked && !isGameOver) {
      borderWidth = "border-2";
      borderColor = "border-[#FF003C]";
      shadowStyle = {
          boxShadow: "0 0 22px rgba(255, 0, 60, 0.8), 0 0 40px rgba(255, 0, 60, 0.35), inset 0 0 22px rgba(255, 0, 60, 0.32)"
      };
  }
  else if (isOverclocked && !isDestroyed && !isGameOver) {
      borderWidth = "border-2";
      borderColor = "border-[#FFD700]";
      shadowStyle = {
          boxShadow: "0 0 26px rgba(255, 215, 0, 0.8), 0 0 48px rgba(255, 190, 0, 0.4), inset 0 0 24px rgba(255, 215, 0, 0.3)"
      };
  }
  else if (isCircuitLockActive) {
      borderColor = "border-primary-green"; 
  }
  else if (isDestroyed) {
      borderColor = isInteracting 
        ? "border-latent-purple" 
        : "border-critical-red animate-pulse";
      
      if (isInteracting) {
          shadowStyle = { boxShadow: `0 0 10px ${PALETTE.PURPLE.PRIMARY}` };
      }
  }
  else if (isInteracting && isDamaged) {
      borderColor = "border-service-pink";
      shadowStyle = { boxShadow: `0 0 10px ${PALETTE.PINK.PRIMARY}` };
  }
  else if (isDamaged) {
      borderColor = "border-alert-yellow/50";
  }

  let bgClass = "bg-black";
  if (transparent) bgClass = "bg-transparent";
  else if (isDestroyed) bgClass = "bg-black/20";

  return (
    <div ref={gameId ? registryRef : undefined} data-panel-id={gameId} className={clsx("relative", className)}>
      <motion.div 
        ref={visualRef} variants={panelVariants} initial="hidden" animate={shakeControls} custom={randSeed}
        className={clsx(
          "w-full h-full relative overflow-hidden flex flex-col group",
          bgClass,
          borderWidth, borderColor, "rounded-sm",
          isCircuitLockActive && !isHijacked && !isOverclocked ? "animate-restore-flash" : "transition-colors duration-300"
        )}
        style={shadowStyle}
      >
        <DotGridBackground className="top-9" />
        {!transparent && <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,10,10,0.4)_50%)] z-0 bg-[length:100%_4px]" />}

        {isHijacked && !isGameOver && (
            <>
              <div className="absolute inset-0 pointer-events-none z-40 border-2 border-[#FF003C]/90 animate-pulse shadow-[inset_0_0_30px_rgba(255,0,60,0.38)]" />
              {/* Diagonal crimson hazard stripes along top & bottom rim */}
              <div
                aria-hidden="true"
                className="absolute top-0 left-0 right-0 h-[5px] pointer-events-none z-50 opacity-90"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(-45deg, rgba(255,0,60,0.65) 0px, rgba(255,0,60,0.65) 6px, rgba(18,0,6,0.92) 6px, rgba(18,0,6,0.92) 12px)',
                }}
              />
              <div
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[5px] pointer-events-none z-50 opacity-90"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(-45deg, rgba(255,0,60,0.65) 0px, rgba(255,0,60,0.65) 6px, rgba(18,0,6,0.92) 6px, rgba(18,0,6,0.92) 12px)',
                }}
              />
            </>
        )}

        {isOverclocked && !isHijacked && !isDestroyed && !isGameOver && (
            <>
              {/* Radiant gold double border (overclock = gold, unmistakable) */}
              <div className="absolute inset-[3px] pointer-events-none z-40 border-2 border-[#FFD700]/80 rounded-[1px] shadow-[0_0_14px_rgba(255,215,0,0.55),inset_0_0_34px_rgba(255,215,0,0.3)]" />
              {/* Gold energy sheen sweeping across the panel */}
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none z-40 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 w-1/3 meso-overclock-sheen"
                  style={{ background: 'linear-gradient(90deg, transparent, rgba(255,236,150,0.16) 40%, rgba(255,255,230,0.28) 50%, rgba(255,236,150,0.16) 60%, transparent)' }}
                />
              </div>
              {/* Corner energy brackets */}
              <div aria-hidden="true" className="absolute top-1 left-1 w-6 h-6 border-t-[3px] border-l-[3px] border-[#FFD700] pointer-events-none z-50 drop-shadow-[0_0_8px_rgba(255,215,0,0.95)]" />
              <div aria-hidden="true" className="absolute top-1 right-1 w-6 h-6 border-t-[3px] border-r-[3px] border-[#FFD700] pointer-events-none z-50 drop-shadow-[0_0_8px_rgba(255,215,0,0.95)]" />
              <div aria-hidden="true" className="absolute bottom-1 left-1 w-6 h-6 border-b-[3px] border-l-[3px] border-[#FFD700] pointer-events-none z-50 drop-shadow-[0_0_8px_rgba(255,215,0,0.95)]" />
              <div aria-hidden="true" className="absolute bottom-1 right-1 w-6 h-6 border-b-[3px] border-r-[3px] border-[#FFD700] pointer-events-none z-50 drop-shadow-[0_0_8px_rgba(255,215,0,0.95)]" />
            </>
        )}
        
        {isCriticalGlobal && (
            <motion.div 
              className="absolute inset-0 pointer-events-none z-50 border-2 border-critical-red/60 shadow-[inset_0_0_30px_#FF003C]"
              animate={heartbeatControls} variants={pulseVariants} initial={{ opacity: 0 }}
            />
        )}
        {title && (
            <IntelligentHeader 
              title={title} health={health} maxHealth={maxHealth} 
              isDestroyed={isDestroyed} isGameOver={isGameOver} gameId={gameId}
            />
        )}
        <div className="relative z-10 p-4 flex-1 min-h-0 flex flex-col">
          {(isDestroyed || isGameOver) && (
              <SafePanelContent fallbackId={`sparks-${gameId}`}>
                  <PanelSparks intensity={isGameOver ? 'extreme' : 'normal'} />
              </SafePanelContent>
          )}
          <div className={clsx("flex-1 min-h-0 flex flex-col relative z-20", isGameOver ? "invisible" : "visible")}>
              {children}
              {isDestroyed && !isGameOver && (
                  <SafePanelContent fallbackId={`breach-${gameId}`}>
                      <BreachOverlay 
                          progress={healthPercent} isVideo={gameId === PanelId.VIDEO} 
                          showInteractive={true} isRepairing={isInteracting} panelId={gameId} 
                      />
                  </SafePanelContent>
              )}
          </div>
          <AnimatePresence>
              {showReboot && <RebootOverlay key="reboot" />}
              {isCircuitLockActive && <CircuitLockOverlay key="lock" />}
          </AnimatePresence>
          {isGameOver && (
              <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-transparent pointer-events-none">
                  <Skull className="text-critical-red animate-pulse w-20 h-20 drop-shadow-[0_0_15px_rgba(255,0,60,0.8)]" />
                  <span className="text-critical-red font-header font-black text-2xl tracking-widest drop-shadow-lg">SYSTEM FAILURE</span>
              </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
