import { create } from 'zustand';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { useStore } from '@/engine/state/global/useStore';
import { rollDraft, UpgradeId } from './upgrades';

/**
 * The run lifecycle, owned by the UI and mirrored to the engine through GameEvents:
 *
 *   title ──startRun──▶ playing ⇄ draft ──▶ victory | defeat ──▶ playing (retry)
 *     └────enterBrowse──▶ browse ──startRun──▶ playing
 */
export type RunPhase = 'title' | 'playing' | 'draft' | 'victory' | 'defeat' | 'browse';

export interface RunSummary {
  score: number;
  kills: number;
  seconds: number;
  wave: number;
  windowsLost: number;
  integrity: number;
  rank: 'S' | 'A' | 'B' | 'C' | null;
}

interface RunState {
  phase: RunPhase;
  wave: number;
  taken: Partial<Record<UpgradeId, number>>;
  offer: UpgradeId[];
  summary: RunSummary | null;
  kills: number;
  windowsLost: number;

  startRun: () => void;
  enterBrowse: () => void;
  openDraft: () => void;
  pickUpgrade: (id: UpgradeId) => void;
  finishRun: (victory: boolean) => void;
  setWave: (wave: number) => void;
  countKill: () => void;
  countWindowLost: () => void;
  resetWindowsLost: () => void;
  toTitle: () => void;
}

const rankFor = (victory: boolean, integrity: number, windowsLost: number): RunSummary['rank'] => {
  if (!victory) return null;
  if (integrity >= 80 && windowsLost === 0) return 'S';
  if (integrity >= 55 && windowsLost <= 2) return 'A';
  if (integrity >= 30) return 'B';
  return 'C';
};

export const useRunStore = create<RunState>()((set, get) => ({
  phase: 'title',
  wave: 0,
  taken: {},
  offer: [],
  summary: null,
  kills: 0,
  windowsLost: 0,

  startRun: () => {
    set({ phase: 'playing', wave: 1, taken: {}, offer: [], summary: null, kills: 0, windowsLost: 0 });
    useStore.getState().setSimulationPaused(false);
    GameEventBus.emit(GameEvents.RUN_START, null);
  },

  enterBrowse: () => {
    set({ phase: 'browse', wave: 0, offer: [], summary: null });
    useStore.getState().setSimulationPaused(false);
    GameEventBus.emit(GameEvents.RUN_STOP, null);
  },

  openDraft: () => {
    if (get().phase !== 'playing') return;
    const offer = rollDraft(get().taken, GameStream.get('SYSTEM_INTEGRITY'));
    set({ phase: 'draft', offer });
    useStore.getState().setSimulationPaused(true);
  },

  pickUpgrade: (id) => {
    const { phase, offer, taken } = get();
    if (phase !== 'draft' || !offer.includes(id)) return;
    set({ phase: 'playing', offer: [], taken: { ...taken, [id]: (taken[id] ?? 0) + 1 } });
    useStore.getState().setSimulationPaused(false);
    GameEventBus.emit(GameEvents.RUN_NEXT_WAVE, { upgrade: id });
  },

  finishRun: (victory) => {
    const { phase, wave, kills, windowsLost } = get();
    if (phase !== 'playing' && phase !== 'draft') return;
    const integrity = Math.max(0, Math.floor(GameStream.get('SYSTEM_INTEGRITY')));
    set({
      phase: victory ? 'victory' : 'defeat',
      offer: [],
      summary: {
        score: GameStream.get('SCORE'),
        kills,
        seconds: Math.round(GameStream.get('RUN_TIME')),
        wave,
        windowsLost,
        integrity,
        rank: rankFor(victory, integrity, windowsLost),
      },
    });
    useStore.getState().setSimulationPaused(true);
  },

  setWave: (wave) => set({ wave }),
  countKill: () => set((s) => ({ kills: s.kills + 1 })),
  countWindowLost: () => set((s) => ({ windowsLost: s.windowsLost + 1 })),
  resetWindowsLost: () => set({ windowsLost: 0 }),
  toTitle: () => {
    set({ phase: 'title', wave: 0, offer: [], summary: null });
    GameEventBus.emit(GameEvents.RUN_STOP, null);
  },
}));
