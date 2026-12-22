import { useEffect, useRef } from 'react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { IPanelSystem } from '@/engine/interfaces';
import { PanelId } from '@/engine/config/PanelConfig';
import { ENGINE_READY_EVENT, LAYOUT_EVENT } from '@/ui/config/DOMConfig';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

export const usePanelRegistry = (id: PanelId) => {
  const elementRef = useRef<HTMLDivElement>(null);
  
  const registerPanel = useGameStore((state) => state.registerPanel);
  const unregisterPanel = useGameStore((state) => state.unregisterPanel);

  useEffect(() => {
    const el = elementRef.current;
    if (!el) return;

    // 1. React State Registration (Immediate)
    registerPanel(id, el);

    // 2. Engine System Registration (With Retry)
    let panelSys: IPanelSystem | undefined;
    let registered = false;
    
    const attemptRegistration = () => {
        if (registered) return;
        try {
            panelSys = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
            if (panelSys) {
                panelSys.register(id, el);
                registered = true;
                // Force a refresh immediately
                panelSys.refreshSingle(id);
            }
        } catch (e) {
            // Engine not ready, wait for next attempt
        }
    };

    // Attempt immediately
    attemptRegistration();

    // Poll until registered (needed because Engine boots async relative to React mount)
    const retryInterval = setInterval(() => {
        if (registered) {
            clearInterval(retryInterval);
        } else {
            attemptRegistration();
        }
    }, 100);

    // 3. Resize Observer
    const observer = new ResizeObserver(() => {
        try {
            // Try getting system fresh in case of HMR/Reload
            if (!panelSys) panelSys = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
            if (panelSys) panelSys.refreshSingle(id);
        } catch {}
    });
    observer.observe(el);

    // Moving or rescaling doesn't fire ResizeObserver
    const remeasure = () => panelSys?.refreshSingle(id);
    window.addEventListener(LAYOUT_EVENT, remeasure);
    // A rebooted OS builds a new engine: register with it too
    const rebind = () => {
      try {
        const next = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
        if (next === panelSys) return;
        panelSys = next;
        registered = true;
        next.register(id, el);
        next.refreshSingle(id);
      } catch {}
    };
    window.addEventListener(ENGINE_READY_EVENT, rebind);
    const unsubRun = GameEventBus.subscribe(GameEvents.RUN_START, remeasure);

    return () => {
      window.removeEventListener(LAYOUT_EVENT, remeasure);
      window.removeEventListener(ENGINE_READY_EVENT, rebind);
      unsubRun();
      clearInterval(retryInterval);
      observer.disconnect();
      unregisterPanel(id);
      try {
          if (panelSys) panelSys.unregister(id);
      } catch {}
    };
  }, [id, registerPanel, unregisterPanel]);

  return elementRef;
};
