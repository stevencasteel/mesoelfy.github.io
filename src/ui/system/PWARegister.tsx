'use client';

import { useEffect, useRef } from 'react';
import { assetUrl } from '@/engine/config/assetUrl';

/**
 * Registers the Service Worker and handles lifecycle updates.
 * Forces a page reload when a new Service Worker takes control.
 */
export const PWARegister = () => {
  const refreshing = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    if (
      window.location.protocol !== 'https:' ||
      (window as unknown as { electron?: unknown }).electron ||
      window.self !== window.top
    ) {
      return;
    }

    const handleControllerChange = () => {
      if (!refreshing.current) {
        refreshing.current = true;
        console.log('// PWA: CONTROLLER CHANGED - RELOADING...');
        window.location.reload();
      }
    };

    // 1. Register
    navigator.serviceWorker
      .register(assetUrl('/sw.js'))
      .then((reg) => {
        // 2. Force an update check immediately on load
        reg.update().catch(() => {});
        console.log('// PWA: REGISTERED', reg.scope);
      })
      .catch(() => {});

    // 3. Listen for the "controlling" event (when new SW takes over)
    // This happens after self.clients.claim() in the SW
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  return null;
};
