import { useState, useEffect, useCallback, useRef } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { LOG_DATA, BOOT_STEP_TIMES, BOOT_COMPLETION_DELAY } from '../data/bootLogs';

interface UseBootSequenceProps {
  onComplete: () => void;
  onBreachStart: () => void;
}

const FINAL_STEP = BOOT_STEP_TIMES.length - 1;

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

export const useBootSequence = ({ onComplete, onBreachStart }: UseBootSequenceProps) => {
  const [embedded] = useState(() => isEmbeddedIframe());
  const [step, setStep] = useState(() => (isEmbeddedIframe() ? FINAL_STEP : 0));
  const [isBreaching, setIsBreaching] = useState(false);
  const breachingRef = useRef(false);

  // Mirror each narrative step into the global boot log (favicon / document title state).
  useEffect(() => {
    const line = LOG_DATA[step];
    if (line) GameEventBus.emit(GameEvents.BOOT_LOG, { message: line.text });
    if (step === FINAL_STEP && !embedded) AudioSystem.playSound('ui_menu_open');
  }, [step, embedded]);

  // Fast, fixed narrative timeline: fully resolved ~3.4s after mount.
  useEffect(() => {
    if (embedded) return;
    const timeouts = BOOT_STEP_TIMES.map((t, s) =>
      s === 0
        ? null
        : setTimeout(() => {
            if (!breachingRef.current) setStep((prev) => (prev < s ? s : prev));
          }, t)
    );
    return () => timeouts.forEach((t) => t && clearTimeout(t));
  }, [embedded]);

  const handleInitialize = useCallback(() => {
    if (breachingRef.current) return;
    breachingRef.current = true;
    setIsBreaching(true);
    onBreachStart();

    AudioSystem.init();
    AudioSystem.playBootSequence();
    AudioSystem.startMusic();

    setStep(FINAL_STEP);
    // Intentionally not cleared on unmount: the hand-off must complete even if the boot
    // screen is torn down mid-transition (e.g. viewport gate toggling).
    setTimeout(onComplete, BOOT_COMPLETION_DELAY);
  }, [onBreachStart, onComplete]);

  return {
    step,
    isBreaching,
    isReady: step >= FINAL_STEP,
    handleInitialize,
    logsToShow: LOG_DATA.slice(0, step + 1),
  };
};
