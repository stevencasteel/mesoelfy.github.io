import { useEffect, useRef } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { COLORS } from '../metaConstants';

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

export const useMetaTheme = () => {
  const metaRef = useRef<HTMLMetaElement | null>(null);
  const bootState = useStore((s) => s.bootState);
  const isSimulationPaused = useStore((s) => s.isSimulationPaused);
  const integrity = useGameStore((s) => s.systemIntegrity);

  // Ensure meta tag exists on mount
  useEffect(() => {
    if (isEmbeddedIframe()) return;
    let meta = document.querySelector("meta[name='theme-color']") as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    metaRef.current = meta;
  }, []);

  useEffect(() => {
    if (isEmbeddedIframe() || !metaRef.current) return;

    let themeHex: string = COLORS.BLACK;
    const safeInt = Math.max(0, integrity);

    if (bootState !== 'standby' && !isSimulationPaused && safeInt > 0) {
      if (safeInt < 30) themeHex = COLORS.RED;
      else if (safeInt < 60) themeHex = COLORS.YELLOW;
    }

    if (metaRef.current.content !== themeHex) {
      metaRef.current.content = themeHex;
    }
  }, [bootState, isSimulationPaused, integrity]);
};
