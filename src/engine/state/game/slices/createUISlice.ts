import { PANEL_KEYS } from '@/engine/state/panelKeys';
import { StateCreator } from 'zustand';
import { GameState } from '../useGameStore';
import { UpgradeOption } from '@/engine/types/game.types';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PanelId } from '@/engine/config/PanelConfig';
import { DamageOptions } from '@/engine/interfaces';
import { GameStream } from '@/engine/state/GameStream';

const MAX_PANEL_HEALTH = 100;

export interface PanelStateRecord {
  id: PanelId;
  health: number;
  isDestroyed: boolean;
}

export interface UISlice {
  panels: Record<string, PanelStateRecord>;
  interactionTarget: PanelId | null;
  availableUpgrades: UpgradeOption[];

  registerPanel: (id: PanelId, element?: HTMLElement) => void;
  unregisterPanel: (id: PanelId) => void;
  setInteractionTarget: (id: PanelId | null) => void;
  
  healPanel: (id: PanelId, amount: number, sourceX?: number) => void;
  damagePanel: (id: PanelId, amount: number, options?: DamageOptions) => void;
  decayPanel: (id: PanelId, amount: number) => void;
  restoreAllPanels: () => number;
  /**
   * Silent full repair: every registered panel back to 100% and online. Emits no panel events
   * (so it can't chain-trigger overclocks); callers announce the repair themselves.
   */
  repairAllPanels: () => void;
  destroyAllPanels: () => void;
  resetUIState: () => void;
}


const calculateIntegrity = (panels: Record<string, { health: number; isDestroyed: boolean }>) => {
    let current = 0;
    let max = 0;
    const values = Object.values(panels);
    if (values.length === 0) return 100;

    for (const p of values) {
        max += MAX_PANEL_HEALTH;
        if (!p.isDestroyed) current += p.health;
    }
    return max > 0 ? (current / max) * 100 : 100;
};

const updateIntegrity = (state: GameState, panels: Record<string, PanelStateRecord>) => {
    const integrity = calculateIntegrity(panels);
    GameStream.set('SYSTEM_INTEGRITY', integrity);
    state.setSystemIntegrity(integrity);
};

export const createUISlice: StateCreator<GameState, [], [], UISlice> = (set, get) => ({
  panels: {},
  interactionTarget: null,
  availableUpgrades: [],

  registerPanel: (id, _element) => {
      void _element;
      set((state) => {
          const existing = state.panels[id];
          const isDead = existing ? existing.isDestroyed : false;
          const hp = existing ? existing.health : MAX_PANEL_HEALTH;
          
          GameStream.set(PANEL_KEYS[id].health, hp);
          GameStream.set(PANEL_KEYS[id].dead, isDead ? 1 : 0);

          const panels: Record<string, PanelStateRecord> = { 
              ...state.panels, 
              [id]: { id, health: hp, isDestroyed: isDead } 
          };
          updateIntegrity(state as GameState, panels);
          return { panels };
      });
  },
  
  unregisterPanel: (id) => set((state) => {
      const next = { ...state.panels };
      delete next[id];
      updateIntegrity(state as GameState, next);
      return { panels: next };
  }),

  setInteractionTarget: (id) => set({ interactionTarget: id }),

  healPanel: (id, amount, sourceX) => {
      const state = get();
      const panel = state.panels[id];
      if (!panel) return;

      const wasDestroyed = panel.isDestroyed;
      let newHealth = panel.health;
      let newDestroyed: boolean = panel.isDestroyed;

      newHealth = Math.min(MAX_PANEL_HEALTH, newHealth + amount);
      GameStream.set(PANEL_KEYS[id].health, newHealth);

      if (wasDestroyed && newHealth >= MAX_PANEL_HEALTH) {
          newDestroyed = false;
          newHealth = MAX_PANEL_HEALTH * 0.3; 
          GameStream.set(PANEL_KEYS[id].health, newHealth); 
          GameStream.set(PANEL_KEYS[id].dead, 0);
          GameEventBus.emit(GameEvents.PANEL_RESTORED, { id, x: sourceX });
          GameEventBus.emit(GameEvents.LOG_DEBUG, { msg: `SECTOR RESTORED: ${id}`, source: 'UISlice' });
      } else if (!wasDestroyed) {
          GameEventBus.emit(GameEvents.PANEL_HEALED, { id, amount });
      } else {
          // Fire generic heal event even when destroyed so visuals trigger
          GameEventBus.emit(GameEvents.PANEL_HEALED, { id, amount });
      }

      set(s => {
          const nextPanels = { ...s.panels, [id]: { ...panel, health: newHealth, isDestroyed: newDestroyed } };
          updateIntegrity(s as GameState, nextPanels);
          return { panels: nextPanels };
      });
  },

  damagePanel: (id, amount, options) => {
      const state = get();
      const panel = state.panels[id];
      if (!panel || panel.isDestroyed) return;

      const silent = options?.silent ?? false;
      const source = options?.source;

      let newHealth = Math.max(0, panel.health - amount);
      let newDestroyed: boolean = panel.isDestroyed;

      GameStream.set(PANEL_KEYS[id].health, newHealth);

      if (newHealth <= 0) {
          newDestroyed = true;
          newHealth = 0;
          GameStream.set(PANEL_KEYS[id].dead, 1);
          // `silent` only suppresses per-tick PANEL_DAMAGED spam (e.g. leech drains); a panel
          // going offline is always announced exactly once.
          GameEventBus.emit(GameEvents.PANEL_DESTROYED, { id });
          GameEventBus.emit(GameEvents.LOG_DEBUG, { msg: `SECTOR LOST: ${id}`, source: 'UISlice' });
      } else if (!silent) {
          GameEventBus.emit(GameEvents.PANEL_DAMAGED, { 
              id, amount, currentHealth: newHealth, 
              sourceX: source?.x, sourceY: source?.y 
          });
      }

      set(s => {
          const nextPanels = { ...s.panels, [id]: { ...panel, health: newHealth, isDestroyed: newDestroyed } };
          updateIntegrity(s as GameState, nextPanels);
          return { panels: nextPanels };
      });
  },

  decayPanel: (id, amount) => {
      const state = get();
      const panel = state.panels[id];
      if (!panel || !panel.isDestroyed) return;

      const newHealth = Math.max(0, panel.health - amount);
      GameStream.set(PANEL_KEYS[id].health, newHealth);

      if (newHealth !== panel.health) {
          set(s => ({
              panels: { ...s.panels, [id]: { ...panel, health: newHealth } }
          }));
      }
  },

  restoreAllPanels: () => {
      const state = get();
      let restoredCount = 0;
      const nextPanels = { ...state.panels };

      for (const key in nextPanels) {
          const pid = key as PanelId;
          const p = nextPanels[key];
          if (p.isDestroyed) {
              const startHealth = MAX_PANEL_HEALTH * 0.3;
              nextPanels[key] = { ...p, isDestroyed: false, health: startHealth };
              GameStream.set(PANEL_KEYS[pid].health, startHealth);
              GameStream.set(PANEL_KEYS[pid].dead, 0);
              GameEventBus.emit(GameEvents.PANEL_RESTORED, { id: pid });
              restoredCount++;
          } else if (p.health < MAX_PANEL_HEALTH) {
              nextPanels[key] = { ...p, health: MAX_PANEL_HEALTH };
              GameStream.set(PANEL_KEYS[pid].health, MAX_PANEL_HEALTH);
          }
      }

      set(s => {
          updateIntegrity(s as GameState, nextPanels);
          return { panels: nextPanels };
      });
      return restoredCount;
  },

  repairAllPanels: () => {
      const nextPanels: Record<string, PanelStateRecord> = {};
      for (const [key, p] of Object.entries(get().panels)) {
          const pid = key as PanelId;
          nextPanels[key] = { ...p, health: MAX_PANEL_HEALTH, isDestroyed: false };
          GameStream.set(PANEL_KEYS[pid].health, MAX_PANEL_HEALTH);
          GameStream.set(PANEL_KEYS[pid].dead, 0);
      }
      set(s => {
          updateIntegrity(s as GameState, nextPanels);
          return { panels: nextPanels };
      });
  },

  destroyAllPanels: () => {
      const state = get();
      const nextPanels = { ...state.panels };
      for (const key in nextPanels) {
          const pid = key as PanelId;
          const p = nextPanels[key];
          nextPanels[key] = { ...p, health: 0, isDestroyed: true };
          GameStream.set(PANEL_KEYS[pid].health, 0);
          GameStream.set(PANEL_KEYS[pid].dead, 1);
          GameEventBus.emit(GameEvents.PANEL_DESTROYED, { id: pid });
      }
      set(s => {
          updateIntegrity(s as GameState, nextPanels);
          return { panels: nextPanels };
      });
  },

  resetUIState: () => {
      const { panels } = get();
      const resetPanels = Object.fromEntries(
          Object.entries(panels).map(([k, v]) => {
              GameStream.set(PANEL_KEYS[k as PanelId].health, MAX_PANEL_HEALTH);
              GameStream.set(PANEL_KEYS[k as PanelId].dead, 0);
              return [k, { ...v, health: MAX_PANEL_HEALTH, isDestroyed: false }];
          })
      );
      set({ panels: resetPanels, interactionTarget: null, availableUpgrades: [] });
      GameStream.set('SYSTEM_INTEGRITY', 100);
      get().setSystemIntegrity(100);
  }
});
