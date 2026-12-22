import { useEffect } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { useRunStore } from '@/engine/run/useRunStore';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

/** Engine events -> run lifecycle. Mounted once by the page. */
export const useRunBridge = () => {
  useEffect(() => {
    const run = () => useRunStore.getState();
    const unsubs = [
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        run().setWave(p.index + 1);
        // Wave 1 opens with a window already down (the tutorial): that one isn't the player's loss
        if (p.index === 0) run().resetWindowsLost();
      }),
      GameEventBus.subscribe(GameEvents.WAVE_CLEARED, () => {
        AudioSystem.playSound('fx_reboot_success');
        run().openDraft();
      }),
      GameEventBus.subscribe(GameEvents.RUN_WON, () => run().finishRun(true)),
      GameEventBus.subscribe(GameEvents.GAME_OVER, () => run().finishRun(false)),
      GameEventBus.subscribe(GameEvents.ENEMY_DESTROYED, () => run().countKill()),
      GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, () => run().countWindowLost()),
    ];
    // "Reboot system" from settings returns the app to the title screen
    const unsubApp = useStore.subscribe((s, prev) => {
      if (s.bootState === 'standby' && prev.bootState !== 'standby') run().toTitle();
    });
    return () => {
      unsubs.forEach((u) => u());
      unsubApp();
    };
  }, []);
};
