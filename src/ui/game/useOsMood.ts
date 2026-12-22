import { useEffect } from 'react';
import { useRunStore } from '@/engine/run/useRunStore';
import { osMood } from '@/engine/graphics/OsMood';
import { useStreamInt } from './useStreamInt';

/** Puts the system's mood on <html>, where the stylesheet turns it into --os. Mounted once by the page. */
export const useOsMood = () => {
  const inRun = useRunStore((s) => s.phase !== 'title' && s.phase !== 'browse');
  const mood = osMood(useStreamInt('SYSTEM_INTEGRITY', 100));
  useEffect(() => {
    document.documentElement.dataset.mood = inRun ? mood : 'safe';
  }, [inRun, mood]);
};
