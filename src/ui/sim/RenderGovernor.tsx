import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { GameStream } from '@/engine/state/GameStream';
import { canStepDown, useRenderScale } from './renderScale';

/** Slower than ~42 fps counts as struggling. */
const SLOW_FRAME = 1 / 42;
/** Struggling this long in a fight trades resolution for speed. */
const PATIENCE_SECONDS = 2;
/** Longer gaps are tab switches and loading hitches, not rendering cost. */
const HITCH = 0.25;

/** Keeps fights smooth on weak GPUs by lowering resolution one step at a time. It never climbs back, so it can't flicker. */
export const RenderGovernor = () => {
  const average = useRef(0);
  const slowFor = useRef(0);

  useFrame((_, delta) => {
    if (delta <= 0 || delta > HITCH || GameStream.get('RUN_ACTIVE') === 0) return;
    average.current += (delta - average.current) * 0.1;
    if (average.current < SLOW_FRAME) {
      slowFor.current = 0;
      return;
    }
    slowFor.current += delta;
    if (slowFor.current < PATIENCE_SECONDS || !canStepDown()) return;
    slowFor.current = 0;
    average.current = 0;
    useRenderScale.getState().stepDown();
  });

  return null;
};
