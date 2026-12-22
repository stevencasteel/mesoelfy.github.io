import { useState } from 'react';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { StreamKey } from '@/engine/state/GameStream';

/** A stream value rounded up to an integer; re-renders only when that integer changes. */
export const useStreamInt = (key: StreamKey, initial = 0): number => {
  const [value, setValue] = useState(initial);
  useGameStream(key, (v) => setValue(Math.ceil(v)));
  return value;
};
