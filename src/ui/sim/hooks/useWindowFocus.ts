import { useEffect } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

export type PortfolioGameControlAction = 'play' | 'pause' | 'mute' | 'unmute';

interface PortfolioGameControlMessage {
  event: 'portfolio_game_control';
  action: PortfolioGameControlAction;
}

const isPortfolioControlMessage = (data: unknown): data is PortfolioGameControlMessage => {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Record<string, unknown>;
  return (
    candidate.event === 'portfolio_game_control' &&
    (candidate.action === 'play' ||
      candidate.action === 'pause' ||
      candidate.action === 'mute' ||
      candidate.action === 'unmute')
  );
};

/**
 * Returns true when running inside an iframe (e.g. stevencasteel.com's ArcadeCabinetFrame).
 */
export const isEmbedded = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const suspendAudio = () => {
  (AudioSystem as { suspend?: () => void }).suspend?.();
};

const resumeAudio = () => {
  (AudioSystem as { resume?: () => void }).resume?.();
};

/**
 * Handles Global Window Focus/Blur, Page Visibility, and iframe `portfolio_game_control`
 * messages across all bootStates (`standby`, `active`, `sandbox`) to pause/resume simulation & audio.
 * INTELLIGENT RESUME: Only resumes if no Modals/Debug menus are active and not externally paused.
 */
export const useWindowFocus = () => {
  const setSimulationPaused = useStore((s) => s.setSimulationPaused);

  useEffect(() => {
    const embedded = isEmbedded();
    let externallyPaused = false;

    const handlePause = () => {
      setSimulationPaused(true);
      suspendAudio();
    };

    const handleResume = () => {
      if (document.hidden || externallyPaused) return;

      // Read fresh state inside closure to avoid stale values
      const state = useStore.getState();
      const isMenuOpen = state.activeModal !== 'none';
      const isDebugBlocking = state.isDebugOpen && !state.isDebugMinimized;

      if (!isMenuOpen && !isDebugBlocking) {
        setSimulationPaused(false);
        resumeAudio();
      }
    };

    // Embedded sessions start paused until focused or explicitly resumed via portfolio_game_control
    if (document.hidden || (embedded && !document.hasFocus())) {
      handlePause();
    }

    // 1. Visibility API (Tab switching)
    const handleVisibility = () => {
      if (document.hidden) handlePause();
      else handleResume();
    };

    // 2. Focus API (Window clicking / iframe focus)
    const handleFocus = () => {
      externallyPaused = false;
      handleResume();
    };

    // 3. Mouse leaving/entering viewport
    const handleMouseLeave = () => {
      handlePause();
    };

    const handleMouseEnter = () => {
      handleResume();
    };

    // 4. Parent iframe control protocol (stevencasteel.com ArcadeCabinetFrame)
    const handleMessage = (event: MessageEvent) => {
      if (!isPortfolioControlMessage(event.data)) return;

      const { action } = event.data;
      const store = useStore.getState();

      if (action === 'pause') {
        externallyPaused = true;
        handlePause();
      } else if (action === 'play') {
        externallyPaused = false;
        handleResume();
      } else if (action === 'mute') {
        if (store.audioSettings.master) {
          store.toggleMaster();
        }
        suspendAudio();
      } else if (action === 'unmute') {
        if (!store.audioSettings.master) {
          store.toggleMaster();
        }
        if (!document.hidden && !externallyPaused) {
          resumeAudio();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handlePause);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('mouseleave', handleMouseLeave);
    document.addEventListener('mouseenter', handleMouseEnter);
    window.addEventListener('message', handleMessage);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handlePause);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('mouseleave', handleMouseLeave);
      document.removeEventListener('mouseenter', handleMouseEnter);
      window.removeEventListener('message', handleMessage);
    };
  }, [setSimulationPaused]);
};
