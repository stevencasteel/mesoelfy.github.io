import { create } from 'zustand';
import { useStore } from '@/engine/state/global/useStore';

type Layer = 'game' | 'backdrop';

/**
 * Highest pixel ratio per layer. The backdrop is soft and dim, so it gives up pixels first; the
 * game layer never drops below one pixel per pixel.
 */
const TIERS: readonly Record<Layer, number>[] = [
  { game: 1.5, backdrop: 1.5 },
  { game: 1.25, backdrop: 1 },
  { game: 1, backdrop: 0.75 },
];

interface RenderScaleState {
  tier: number;
  stepDown: () => void;
}

export const useRenderScale = create<RenderScaleState>((set) => ({
  tier: 0,
  stepDown: () => set((s) => ({ tier: Math.min(s.tier + 1, TIERS.length - 1) })),
}));

export const canStepDown = () => useRenderScale.getState().tier < TIERS.length - 1;

/** The `dpr` range for a canvas: follows the display up to this layer's current limit. */
export const useLayerDpr = (layer: Layer): [number, number] => {
  const potato = useStore((s) => s.graphicsMode === 'POTATO');
  const tier = useRenderScale((s) => s.tier);
  const max = TIERS[potato ? TIERS.length - 1 : tier][layer];
  return [Math.min(1, max), max];
};
