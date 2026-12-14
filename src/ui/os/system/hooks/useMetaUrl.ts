import { useEffect, useRef } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const safeReplaceHash = (hash: string) => {
  try {
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', hash);
    }
  } catch {
    // Ignore SecurityError / restricted history contexts
  }
};

const THROTTLE_MS = 500;

export const useMetaUrl = (bootLogMessage: string | null) => {
  const bootState = useStore((s) => s.bootState);
  const isSimulationPaused = useStore((s) => s.isSimulationPaused);
  const isBreaching = useStore((s) => s.isBreaching);

  const integrity = useGameStore((s) => s.systemIntegrity);
  const isZenMode = useGameStore((s) => s.isZenMode);

  const lastUpdate = useRef(0);

  // 1. Boot Sequence Updates
  useEffect(() => {
    if (isEmbeddedIframe()) return;
    if (bootState === 'standby' && bootLogMessage) {
      const safeMsg = bootLogMessage.replace(/>/g, '').replace(/\./g, '').trim().replace(/ /g, '_');
      safeReplaceHash(`#/BOOT/${safeMsg}`);
    }
  }, [bootLogMessage, bootState]);

  // 2. Game State Updates (Throttled >= 500ms)
  useEffect(() => {
    if (isEmbeddedIframe()) return;

    const update = () => {
      if (bootState === 'standby') return;

      const now = Date.now();
      if (now - lastUpdate.current < THROTTLE_MS) return;

      const safeInt = Math.floor(Math.max(0, integrity));
      const isGameOver = safeInt <= 0;
      let hash = '';

      if (isSimulationPaused) {
        hash = '#/SYSTEM_LOCKED/AWAITING_INPUT';
      } else if (bootState === 'sandbox') {
        hash = '#/SIMULATION/HOLO_DECK';
      } else if (isZenMode) {
        hash = '#/VIBING';
      } else if (isGameOver) {
        hash = '#/STATUS:CRITICAL/SYSTEM_FAILURE';
      } else if (safeInt < 30) {
        hash = `#/STATUS:CRITICAL/OS_INT:${safeInt}%`;
      } else {
        let status = 'STABLE';
        if (safeInt < 60) status = 'CAUTION';
        hash = `#/STATUS:${status}/OS_INT:${safeInt}%`;
      }

      safeReplaceHash(hash);
      lastUpdate.current = now;
    };

    const interval = setInterval(update, THROTTLE_MS);
    return () => clearInterval(interval);
  }, [bootState, isSimulationPaused, integrity, isBreaching, isZenMode]);
};
