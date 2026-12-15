import { clsx } from 'clsx';
import { motion, AnimatePresence, useAnimation, MotionStyle } from 'framer-motion';
import { CSSProperties, ReactNode, useEffect as useReactEffect, useState as useReactState, useRef as useReactRef } from 'react';
import { usePanelRegistry } from '@/ui/sim/hooks/usePanelRegistry';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { Skull } from 'lucide-react';
import { PanelSparks } from './PanelSparks';
import { RebootOverlay } from '@/ui/kit/molecules/panel/RebootOverlay';
import { IntelligentHeader } from '@/ui/kit/molecules/panel/IntelligentHeader';
import { BreachOverlay } from '@/ui/kit/molecules/panel/BreachOverlay';
import { SafePanelContent } from './SafePanelContent';
import { DotGridBackground } from './DotGridBackground';
import { PanelId } from '@/engine/config/PanelConfig';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PanelCracks } from '@/ui/kit/molecules/panel/PanelCracks';
import { HUD_COLORS, HAZARD_STRIPES, getPanelHealthTier, hudRgba } from '@/ui/config/HudColors';
import { useCombatScrimMask } from '@/ui/hooks/useCombatScrimMask';
import { SimBeat, SimBeatTask, getSimTime, prefersReducedMotion } from '@/ui/hooks/useSimClock';

const DEFAULT_MAX_HEALTH = 100;

/** Hit reaction timings (simulation seconds). */
const JOLT_S = 0.2;
const JOLT_RETRIGGER_S = 0.12;
/**
 * The red hit flash is a < 250 ms transient. Sustained contact (drillers parked on the rim, boss
 * beams sweeping through) emits PANEL_DAMAGED every few ticks; it may re-flash at most once per
 * refractory window, so a SECURE panel's frame never reads as "stuck red". The frame colour
 * otherwise follows ONLY this panel's own state (secure green / hijack orange + hazard stripes /
 * overclock green-white + ⚡ / damaged coral / critical red pulse / offline red).
 */
const HIT_FLASH_S = 0.22;
const HIT_FLASH_REFRACTORY_S = 0.9;

const seedFromTitle = (title?: string): number => {
  let h = 7;
  const t = title || 'PANEL';
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return h % 9973;
};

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
  const isInteracting = useGameStore(state => !!(gameId && state.interactionTarget === gameId));
  const panelState = useGameStore((state) => gameId ? state.panels[gameId] : null);
  
  const health = panelState ? panelState.health : maxHealth;
  const isDestroyed = panelState ? panelState.isDestroyed : false;
  const healthPercent = Math.max(0, Math.min(100, (health / maxHealth) * 100));
  const isDamaged = !isDestroyed && health < maxHealth;
  // Status semantics: >=70% SECURE, 35-70% DAMAGED, <35% CRITICAL
  const healthTier = getPanelHealthTier(health, maxHealth);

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
  const randSeed = (title?.length || 5) % 2 === 0 ? 1 : -1;

  useReactEffect(() => {
      if (isGameOver) {
          shakeControls.start("shattered");
      } else {
          shakeControls.start("visible");
      }
  }, [isGameOver, shakeControls]);

  // HIT REACTION: short jolt (2-4px) + red border flash on every PANEL_DAMAGED hit. Timed in game
  // seconds via the shared SimBeat loop and written straight to the DOM (no React renders). The
  // jolt uses the independent CSS `translate` property so it never fights framer-motion's transform.
  const hitFlashRef = useReactRef<HTMLDivElement>(null);
  const bodyRef = useReactRef<HTMLDivElement>(null);
  const scrimRef = useReactRef<HTMLDivElement>(null);
  useCombatScrimMask(bodyRef, scrimRef);
  useReactEffect(() => {
    if (!gameId) return;
    let joltT0 = -1;
    let joltAmp = 0;
    let flashT0 = -1;
    let flashPeak = 0;
    const reduced = prefersReducedMotion();

    const flashLevel = (now: number) => {
      if (flashT0 < 0) return 0;
      const t = now - flashT0;
      if (t < 0 || t >= HIT_FLASH_S) return 0;
      const k = 1 - t / HIT_FLASH_S;
      return flashPeak * k * k;
    };

    const task: SimBeatTask = (now) => {
      let alive = false;
      const el = visualRef.current;
      if (el) {
        const tj = now - joltT0;
        if (!reduced && joltT0 >= 0 && tj >= 0 && tj < JOLT_S) {
          const k = 1 - tj / JOLT_S;
          const d = joltAmp * k * k;
          const ph = tj * Math.PI * 2 * 26;
          el.style.translate = `${(Math.sin(ph) * d).toFixed(2)}px ${(Math.cos(ph * 1.3) * d * 0.45).toFixed(2)}px`;
          alive = true;
        } else if (el.style.translate) {
          el.style.translate = '';
        }
      }
      const f = flashLevel(now);
      if (hitFlashRef.current) hitFlashRef.current.style.opacity = f > 0.001 ? f.toFixed(3) : '0';
      if (f > 0.001) alive = true;
      return alive;
    };

    const unsub = GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
      if (p.id !== gameId) return;
      const now = getSimTime();
      const amount = Math.max(0, p.amount || 0);
      if (joltT0 < 0 || now < joltT0 || now - joltT0 > JOLT_RETRIGGER_S) {
        joltT0 = now;
        joltAmp = Math.min(4, 2 + amount / 6);
      }
      // Fresh hit -> flash; continuous contact inside the refractory window only jolts.
      if (flashT0 < 0 || now < flashT0 || now - flashT0 >= HIT_FLASH_REFRACTORY_S) {
        flashPeak = Math.min(1, 0.55 + amount / 20);
        flashT0 = now;
      }
      SimBeat.start(task);
    });

    const node = visualRef.current;
    return () => {
      unsub();
      SimBeat.stop(task);
      if (node) node.style.translate = '';
    };
  }, [gameId, visualRef]);

  // SECTOR CLIMAX (boss stage start): Core restores every panel; each one flashes its green
  // circuit-lock so the restore reads on the panels themselves, not only in the band/log.
  useReactEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, () => {
      setShowCircuitLock(true);
      if (hideTimer !== null) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        setShowCircuitLock(false);
        hideTimer = null;
      }, 1200);
    });
    return () => {
      unsub();
      if (hideTimer !== null) clearTimeout(hideTimer);
    };
  }, []);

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
  // SECURE frames read green (not near-black) so frame colour always mirrors the header state
  let borderColor = "border-primary-green-dim/55";
  let shadowStyle: MotionStyle = {};

  let frameAnim = "";
  if (isHijacked && !isGameOver) {
      // Hijack = ORANGE + hazard stripes everywhere (matches the leech drain tether)
      borderWidth = "border-2";
      borderColor = "border-hijack-amber";
      shadowStyle = {
          boxShadow: `0 0 18px ${hudRgba(HUD_COLORS.HIJACK, 0.6)}, inset 0 0 18px ${hudRgba(HUD_COLORS.HIJACK, 0.22)}`
      };
  }
  else if (isOverclocked && !isDestroyed && !isGameOver) {
      // Overclock = bright green-white (beneficial family), never gold
      borderWidth = "border-2";
      borderColor = "border-overclock-green";
      frameAnim = "meso-overclock-glow";
  }
  else if (isCircuitLockActive) {
      borderColor = "border-primary-green"; 
  }
  else if (isDestroyed) {
      borderColor = isInteracting 
        ? "border-[#00F0FF]" 
        : "border-critical-red animate-pulse";
      
      if (isInteracting) {
          shadowStyle = { boxShadow: `0 0 12px ${HUD_COLORS.REPAIR}` };
      }
  }
  else if (isInteracting && isDamaged) {
      borderColor = "border-[#00F0FF]/80";
      shadowStyle = { boxShadow: `0 0 10px ${HUD_COLORS.REPAIR}` };
  }
  else if (healthTier === 'critical') {
      // Critical = red border PULSE (+ the header chip); no red crack lines
      borderWidth = "border-2";
      borderColor = "border-critical-red";
      frameAnim = "meso-critical-pulse";
  }
  else if (healthTier === 'damaged') {
      borderColor = "border-damage-coral/60";
  }

  let bgClass = "bg-black";
  if (transparent) bgClass = "bg-transparent";
  else if (isDestroyed) bgClass = "bg-black/20";

  // Per-panel phase offset for the boss phase-III interference (CSS reads --meso-glitch-delay), so
  // the five panels never glitch in lock-step.
  const glitchStyle = { '--meso-glitch-delay': `${-((seedFromTitle(title) % 23) / 10).toFixed(1)}s` } as CSSProperties;

  return (
    <div ref={gameId ? registryRef : undefined} data-panel-id={gameId} data-health-tier={healthTier} className={clsx("relative", className)} style={glitchStyle}>
      <motion.div 
        ref={visualRef} variants={panelVariants} initial="hidden" animate={shakeControls} custom={randSeed}
        className={clsx(
          "meso-panel w-full h-full relative overflow-hidden flex flex-col group",
          bgClass,
          borderWidth, borderColor, "rounded-sm",
          isCircuitLockActive && !isHijacked && !isOverclocked ? "animate-restore-flash" : clsx("transition-colors duration-300", frameAnim)
        )}
        style={shadowStyle}
      >
        <DotGridBackground className="top-9" />
        {!transparent && <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,10,10,0.4)_50%)] z-0 bg-[length:100%_4px]" />}

        {isHijacked && !isGameOver && (
            <>
              <div className="absolute inset-0 pointer-events-none z-40 border-2 border-hijack-amber/90 shadow-[inset_0_0_26px_rgba(255,159,26,0.28)]" />
              {/* Orange/black diagonal hazard stripes marching along the whole rim: hijack never
                  reads as a plain warm frame (overclock is green-white, damage is red) */}
              <div aria-hidden="true" className="absolute top-0 left-0 right-0 h-[7px] pointer-events-none z-50 meso-hazard-march" style={{ backgroundImage: HAZARD_STRIPES(0.92) }} />
              <div aria-hidden="true" className="absolute bottom-0 left-0 right-0 h-[7px] pointer-events-none z-50 meso-hazard-march" style={{ backgroundImage: HAZARD_STRIPES(0.92) }} />
              <div aria-hidden="true" className="absolute top-0 bottom-0 left-0 w-[5px] pointer-events-none z-50 meso-hazard-march" style={{ backgroundImage: HAZARD_STRIPES(0.85) }} />
              <div aria-hidden="true" className="absolute top-0 bottom-0 right-0 w-[5px] pointer-events-none z-50 meso-hazard-march" style={{ backgroundImage: HAZARD_STRIPES(0.85) }} />
            </>
        )}

        {isOverclocked && !isHijacked && !isDestroyed && !isGameOver && (
            <>
              {/* Green-white inner rim (overclock = beneficial family, distinct from hijack orange) */}
              <div className="absolute inset-[3px] pointer-events-none z-40 border border-overclock-green/70 rounded-[1px] shadow-[inset_0_0_28px_rgba(200,255,158,0.2)]" />
              {/* Green-white energy sweep across the panel */}
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none z-40 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 w-1/3 meso-overclock-sheen"
                  style={{ background: 'linear-gradient(90deg, transparent, rgba(200,255,158,0.12) 40%, rgba(240,255,228,0.24) 50%, rgba(200,255,158,0.12) 60%, transparent)' }}
                />
              </div>
              {/* Corner energy brackets */}
              <div aria-hidden="true" className="absolute top-1 left-1 w-6 h-6 border-t-[3px] border-l-[3px] border-overclock-green pointer-events-none z-50 drop-shadow-[0_0_7px_rgba(200,255,158,0.95)]" />
              <div aria-hidden="true" className="absolute top-1 right-1 w-6 h-6 border-t-[3px] border-r-[3px] border-overclock-green pointer-events-none z-50 drop-shadow-[0_0_7px_rgba(200,255,158,0.95)]" />
              <div aria-hidden="true" className="absolute bottom-1 left-1 w-6 h-6 border-b-[3px] border-l-[3px] border-overclock-green pointer-events-none z-50 drop-shadow-[0_0_7px_rgba(200,255,158,0.95)]" />
              <div aria-hidden="true" className="absolute bottom-1 right-1 w-6 h-6 border-b-[3px] border-r-[3px] border-overclock-green pointer-events-none z-50 drop-shadow-[0_0_7px_rgba(200,255,158,0.95)]" />
            </>
        )}
        
        {/* Hit flash: red border + inner glow, opacity driven per hit in game time */}
        <div
          ref={hitFlashRef}
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-[48] border-2 border-[#FF3B30]"
          style={{ opacity: 0, boxShadow: 'inset 0 0 26px rgba(255,59,48,0.55), 0 0 18px rgba(255,59,48,0.6)' }}
        />

        {/* BOSS PHASE III interference: shown only while <html data-meso-boss-phase="3"> (CSS). It is
            colour-neutral -- brief brown-out flickers, a faint rolling scan band and thin torn slices --
            so it never re-colours the panel's state (the title bar adds a jitter + RGB fringe). */}
        {!isGameOver && (
          <div aria-hidden="true" className="meso-p3-glitch absolute inset-0 pointer-events-none z-[47] overflow-hidden">
            <div className="meso-p3-dropout absolute inset-0" />
            <div className="meso-p3-roll absolute inset-x-0" />
            <div className="meso-p3-tear absolute inset-x-0" />
            <div className="meso-p3-tear-b absolute inset-x-0" />
          </div>
        )}

        {/* Subtle white glass hairlines at low health (critical reads via the red border pulse) */}
        {!isDestroyed && !isGameOver && !isHijacked && !isOverclocked && (
          <PanelCracks level={healthTier === 'critical' ? 2 : healthTier === 'damaged' ? 1 : 0} seed={seedFromTitle(title)} headerOffset={title ? 41 : 0} />
        )}

        {title && (
            <IntelligentHeader 
              title={title} health={health} maxHealth={maxHealth} 
              isDestroyed={isDestroyed} isGameOver={isGameOver} gameId={gameId}
            />
        )}
        <div className="meso-panel-content relative z-10 p-4 flex-1 min-h-0 flex flex-col">
          {(isDestroyed || isGameOver) && (
              <SafePanelContent fallbackId={`sparks-${gameId}`}>
                  <PanelSparks intensity={isGameOver ? 'extreme' : 'normal'} />
              </SafePanelContent>
          )}
          {/* COMBAT GROUND LAYER: while combat is live a dark scrim covers this body (CSS keyed off
              html[data-meso-combat]) so entities pop over portraits and text; [data-combat-exempt]
              readouts get holes cut in it and stay fully lit. Title bar stays lit. */}
          <div
            ref={bodyRef}
            className={clsx("meso-panel-body flex-1 min-h-0 flex flex-col relative z-20", isGameOver ? "invisible" : "visible")}
            data-dim={!isDestroyed && !isGameOver ? '1' : '0'}
          >
              {children}
              <div ref={scrimRef} aria-hidden="true" className="meso-combat-scrim" />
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
                  <Skull className="text-critical-red animate-pulse w-20 h-20 drop-shadow-[0_0_15px_rgba(255,59,48,0.8)]" />
                  <span className="text-critical-red font-header font-black text-2xl tracking-widest drop-shadow-lg">SYSTEM FAILURE</span>
              </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
