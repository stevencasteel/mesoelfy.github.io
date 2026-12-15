import { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { clsx } from 'clsx';
import { DOM_ATTR } from '@/ui/config/DOMConfig';
import { PALETTE } from '@/engine/config/Palette';

const HIT_RED = '#FF3B30';

export const CustomCursor = () => {
  const [isCoarsePointer, setIsCoarsePointer] = useState(true);
  const [isHovering, setIsHovering] = useState(false);
  const [isClicking, setIsClicking] = useState(false);
  const [isOnScrollbar, setIsOnScrollbar] = useState(false);
  const [isHit, setIsHit] = useState(false);

  const cursorRef = useRef<HTMLDivElement>(null);
  const hoveringRef = useRef(false);
  const scrollbarRef = useRef(false);
  const hitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bootState = useStore((s) => s.bootState);
  const activeModal = useStore((s) => s.activeModal);
  const isDebugOpen = useStore((s) => s.isDebugOpen);
  const isBreaching = useStore((s) => s.isBreaching);
  const sessionId = useStore((s) => s.sessionId);
  const isMetamorphosizing = useStore((s) => s.isMetamorphosizing);

  const systemIntegrity = useGameStore((state) => state.systemIntegrity);
  const isZenMode = useGameStore((state) => state.isZenMode);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    const updatePointer = () => setIsCoarsePointer(mq.matches);
    updatePointer();
    mq.addEventListener('change', updatePointer);
    return () => mq.removeEventListener('change', updatePointer);
  }, []);

  const isGameActive = bootState === 'active';
  const isMenuOpen = activeModal !== 'none' || isDebugOpen;
  const isGameOver = systemIntegrity <= 0;

  const showCustomCursor =
    !isCoarsePointer &&
    !isMetamorphosizing &&
    ((!isGameActive && !isBreaching) || isMenuOpen || (isGameOver && !isZenMode)) &&
    !isOnScrollbar;

  useEffect(() => {
    if (isCoarsePointer) return;
    const unsub = GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => {
      setIsHit(true);
      if (hitTimer.current) clearTimeout(hitTimer.current);
      hitTimer.current = setTimeout(() => setIsHit(false), 150);
    });
    return () => {
      unsub();
      if (hitTimer.current) clearTimeout(hitTimer.current);
    };
  }, [sessionId, bootState, isCoarsePointer]);

  useEffect(() => {
    if (isCoarsePointer) return;
    const move = (e: MouseEvent) => {
      if (cursorRef.current) {
        cursorRef.current.style.transform = `translate3d(${e.clientX - 5.5}px, ${e.clientY - 3.2}px, 0)`;
      }
      const target = e.target as HTMLElement | null;
      const nextHover = !!target?.closest?.(`button, a, input, textarea, select, label, [${DOM_ATTR.INTERACTIVE}="true"]`);
      if (nextHover !== hoveringRef.current) {
        hoveringRef.current = nextHover;
        setIsHovering(nextHover);
      }
      const onScroll = e.clientX >= window.innerWidth - 14 || e.clientY >= window.innerHeight - 14;
      if (onScroll !== scrollbarRef.current) {
        scrollbarRef.current = onScroll;
        setIsOnScrollbar(onScroll);
      }
    };
    const down = () => setIsClicking(true);
    const up = () => setIsClicking(false);
    window.addEventListener('mousemove', move, { passive: true });
    window.addEventListener('mousedown', down);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mousedown', down);
      window.removeEventListener('mouseup', up);
    };
  }, [isCoarsePointer]);

  if (isCoarsePointer) return null;

  // Damage red (#FF3B30), never the crimson-pink: pink/magenta is reserved for enemy bullets.
  // Hover = white (Round 4: no yellow UI; yellow is the mitosis enemy's body only).
  const cursorColor = isHit ? HIT_RED : isHovering ? PALETTE.MONO.WHITE : PALETTE.GREEN.PRIMARY;

  const cursorShadow = isHit
    ? `drop-shadow(0 0 15px ${HIT_RED})`
    : isHovering
      ? `drop-shadow(0 0 10px rgba(255,255,255,0.85))`
      : `drop-shadow(0 0 8px ${PALETTE.GREEN.PRIMARY})`;

  return (
    <div
      ref={cursorRef}
      aria-hidden="true"
      className={clsx(
        "fixed top-0 left-0 pointer-events-none z-cursor will-change-transform",
        isHovering && showCustomCursor && !isHit ? "mix-blend-difference" : ""
      )}
      style={{ transform: 'translate3d(-100px, -100px, 0)' }}
    >
      <AnimatePresence mode="wait">
        {showCustomCursor && (
          <motion.div
            key="custom-cursor"
            initial={{ opacity: 0, scale: 0 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0 }}
            transition={{ duration: 0.2 }}
            className="relative"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              className={`transition-transform duration-100 ${isClicking ? 'scale-90' : 'scale-100'} ${isHit ? 'scale-125' : ''}`}
              style={{ filter: cursorShadow, fill: cursorColor, transition: 'fill 0.1s ease, filter 0.1s ease' }}
            >
              <path d="M5.5 3.21l12.32 12.32-4.5 1.12 3.5 3.5-2.12 2.12-3.5-3.5-1.12 4.5z" />
            </svg>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
