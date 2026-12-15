import { useState, useEffect, useCallback, useRef } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { LOG_DATA, BOOT_STEP_TIMES, BOOT_COMPLETION_DELAY, BOOT_LINE_COUNT, BOOT_LINE_GAP } from '../data/bootLogs';

interface UseBootSequenceProps {
  onComplete: () => void;
  onBreachStart: () => void;
}

const FINAL_STEP = BOOT_LINE_COUNT - 1;

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Boot narrative driver.
 *
 * - `step`      — the line currently on screen (drives the narrative accent / panel moods).
 * - `completed` — how many lines have FULLY typed. Every progress readout derives from this, so
 *                 nothing claims 100% / 7-of-7 while a line is still typing.
 *
 * A line starts at its nominal BOOT_STEP_TIMES slot, but never before the previous line has typed
 * out (+ BOOT_LINE_GAP): on a slow machine the schedule stretches instead of overlapping.
 */
export const useBootSequence = ({ onComplete, onBreachStart }: UseBootSequenceProps) => {
  const [embedded] = useState(() => isEmbeddedIframe());
  const [step, setStep] = useState(() => (embedded ? FINAL_STEP : 0));
  const [completed, setCompleted] = useState(() => (embedded ? BOOT_LINE_COUNT : 0));
  const [lineStarts, setLineStarts] = useState<number[]>(() => (embedded ? [...BOOT_STEP_TIMES] : [0]));
  const [isBreaching, setIsBreaching] = useState(false);
  const breachingRef = useRef(false);
  const mountRef = useRef(0);

  useEffect(() => {
    mountRef.current = now();
  }, []);

  // Mirror each narrative step into the global boot log (favicon / document title state).
  useEffect(() => {
    const line = LOG_DATA[step];
    if (line) GameEventBus.emit(GameEvents.BOOT_LOG, { message: line.text });
  }, [step]);

  useEffect(() => {
    if (completed >= BOOT_LINE_COUNT && !embedded && !breachingRef.current) AudioSystem.playSound('ui_menu_open');
  }, [completed, embedded]);

  // Queue the next line once the current one has typed out.
  useEffect(() => {
    if (embedded || breachingRef.current) return;
    if (completed !== step + 1 || step >= FINAL_STEP) return;
    const next = step + 1;
    const elapsed = now() - mountRef.current;
    const wait = Math.max(BOOT_LINE_GAP, BOOT_STEP_TIMES[next] - elapsed);
    const t = setTimeout(() => {
      if (breachingRef.current) return;
      const startedAt = Math.round(now() - mountRef.current);
      setLineStarts((prev) => {
        if (prev.length > next) return prev;
        const out = prev.slice();
        out[next] = startedAt;
        return out;
      });
      setStep((prev) => (prev < next ? next : prev));
    }, wait);
    return () => clearTimeout(t);
  }, [completed, step, embedded]);

  /** Called by the typed line `index` once its text has fully printed. */
  const handleLineTyped = useCallback((index: number) => {
    setCompleted((prev) => (prev === index ? index + 1 : prev));
  }, []);

  const handleInitialize = useCallback(() => {
    if (breachingRef.current) return;
    breachingRef.current = true;
    setIsBreaching(true);
    onBreachStart();

    AudioSystem.init();
    AudioSystem.playBootSequence();
    AudioSystem.startMusic();

    // Skip: resolve the whole narrative at once (every line printed, every readout complete).
    const elapsed = Math.round(now() - mountRef.current);
    setLineStarts((prev) => {
      const out = prev.slice();
      for (let i = 0; i < BOOT_LINE_COUNT; i++) if (out[i] === undefined) out[i] = elapsed;
      return out;
    });
    setStep(FINAL_STEP);
    setCompleted(BOOT_LINE_COUNT);
    // Intentionally not cleared on unmount: the hand-off must complete even if the boot
    // screen is torn down mid-transition (e.g. viewport gate toggling).
    setTimeout(onComplete, BOOT_COMPLETION_DELAY);
  }, [onBreachStart, onComplete]);

  return {
    step,
    completed,
    lineStarts,
    isBreaching,
    isReady: completed >= BOOT_LINE_COUNT,
    handleInitialize,
    handleLineTyped,
    logsToShow: LOG_DATA.slice(0, step + 1),
  };
};
