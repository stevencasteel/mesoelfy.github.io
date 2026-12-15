import { useState, useEffect } from 'react';
import { VideoPlaylistService, VideoDef } from '../molecules/VideoPlaylistService';

const RETUNE_MS = 700;
const MIN_CYCLE_MS = 9000;

/**
 * Drives one HOLO_COMM channel. The feeds themselves are procedural (no embeds), so the
 * playlist entry only provides the channel's source id / outbound link. Channels are live the
 * moment they mount; when the source rotates we raise a brief non-blocking `isRetuning` flag
 * (a glitch accent) instead of masking the feed behind a placeholder.
 */
export const useHoloCycler = (slotIndex: number, isSystemActive: boolean) => {
  const [currentVideo, setCurrentVideo] = useState<VideoDef | null>(null);
  const [isRetuning, setIsRetuning] = useState(false);

  useEffect(() => {
    if (!isSystemActive) return;

    let cancelled = false;
    let heldId: string | null = null;
    let cycleTimer: ReturnType<typeof setTimeout> | undefined;
    let retuneTimer: ReturnType<typeof setTimeout> | undefined;

    const swap = (isFirst: boolean) => {
      if (cancelled) return;
      if (heldId) VideoPlaylistService.release(heldId);
      const next = VideoPlaylistService.acquire();
      heldId = next.id;
      setCurrentVideo(next);

      if (!isFirst) {
        setIsRetuning(true);
        clearTimeout(retuneTimer);
        retuneTimer = setTimeout(() => {
          if (!cancelled) setIsRetuning(false);
        }, RETUNE_MS);
      }

      // Stagger channels so they never retune in lockstep.
      cycleTimer = setTimeout(() => swap(false), Math.max(MIN_CYCLE_MS, next.duration - 2000) + slotIndex * 1300);
    };

    const startTimer = setTimeout(() => swap(true), 0);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      clearTimeout(cycleTimer);
      clearTimeout(retuneTimer);
      if (heldId) VideoPlaylistService.release(heldId);
    };
  }, [isSystemActive, slotIndex]);

  return {
    videoId: isSystemActive ? currentVideo?.id ?? null : null,
    isRetuning: isSystemActive && isRetuning,
  };
};
