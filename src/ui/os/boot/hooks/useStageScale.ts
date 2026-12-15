import { useEffect, useState } from 'react';

export type BootLayout = 'wide' | 'compact';

export const WIDE_STAGE = { w: 1600, h: 900 } as const;
export const COMPACT_STAGE = { w: 720, h: 900 } as const;

interface StageMetrics {
  layout: BootLayout;
  scale: number;
}

const compute = (): StageMetrics => {
  if (typeof window === 'undefined') return { layout: 'wide', scale: 1 };
  const w = window.innerWidth;
  const h = window.innerHeight;
  const wide = w >= 1080 && h >= 540 && w / h >= 1.3;
  const stage = wide ? WIDE_STAGE : COMPACT_STAGE;
  const scale = Math.max(0.35, Math.min(2.4, Math.min(w / stage.w, h / stage.h)));
  return { layout: wide ? 'wide' : 'compact', scale: Math.floor(scale * 1000) / 1000 };
};

/** Fits a fixed-size composition stage to the viewport (letterboxed, background stays full-bleed). */
export const useStageScale = (): StageMetrics => {
  const [metrics, setMetrics] = useState<StageMetrics>(compute);

  useEffect(() => {
    const onResize = () => {
      const next = compute();
      setMetrics((prev) => (prev.layout === next.layout && prev.scale === next.scale ? prev : next));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return metrics;
};
