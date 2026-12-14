import { useEffect, useRef } from 'react';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IInteractionSystem } from '@/engine/interfaces';
import { ViewportHelper } from '@/engine/math/ViewportHelper';

export const useInteractionZone = (id: string) => {
  const elementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = elementRef.current;
    if (!el) return;

    let sys: IInteractionSystem | undefined;
    let registered = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    // Polling logic to wait for engine init
    const attemptReg = () => {
        try {
            sys = ServiceLocator.getSystem<IInteractionSystem>('InteractionSystem');
            if (sys) {
                const rect = el.getBoundingClientRect();
                const worldRect = ViewportHelper.domToWorld(id, rect);
                sys.registerZone(id, worldRect);
                registered = true;
                if (interval !== null) {
                    clearInterval(interval);
                    interval = null;
                }
            }
        } catch {}
    };

    const observer = new ResizeObserver(() => {
        if (sys) {
            const rect = el.getBoundingClientRect();
            const worldRect = ViewportHelper.domToWorld(id, rect);
            sys.registerZone(id, worldRect);
        }
    });
    observer.observe(el);

    // Initial attempt
    attemptReg();

    if (!registered) {
        interval = setInterval(() => {
            if (registered) {
                if (interval !== null) {
                    clearInterval(interval);
                    interval = null;
                }
                return;
            }
            attemptReg();
        }, 100);
    }

    return () => {
        if (interval !== null) clearInterval(interval);
        observer.disconnect();
        if (sys) sys.unregisterZone(id);
    };
  }, [id]);

  return elementRef;
};
