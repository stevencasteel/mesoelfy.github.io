import { useEffect, useState } from 'react';

/**
 * Tracks `document.hidden` reactively so WebGL canvases can set `frameloop="never"`
 * when backgrounded or switched away from.
 */
export const useDocumentHidden = (): boolean => {
  const [hidden, setHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  return hidden;
};
