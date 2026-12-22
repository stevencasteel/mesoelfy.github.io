import { useEffect, useRef } from 'react';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IInteractionSystem } from '@/engine/interfaces';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { ENGINE_READY_EVENT, LAYOUT_EVENT } from '@/ui/config/DOMConfig';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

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

    const remeasure = () => sys?.registerZone(id, ViewportHelper.domToWorld(id, el.getBoundingClientRect()));
    window.addEventListener(LAYOUT_EVENT, remeasure);
    const rebind = () => {
      try {
        sys = ServiceLocator.getSystem<IInteractionSystem>('InteractionSystem');
        registered = true;
        remeasure();
      } catch {}
    };
    window.addEventListener(ENGINE_READY_EVENT, rebind);
    const unsubRun = GameEventBus.subscribe(GameEvents.RUN_START, remeasure);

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
        window.removeEventListener(LAYOUT_EVENT, remeasure);
        window.removeEventListener(ENGINE_READY_EVENT, rebind);
        unsubRun();
        if (interval !== null) clearInterval(interval);
        observer.disconnect();
        if (sys) sys.unregisterZone(id);
    };
  }, [id]);

  return elementRef;
};
