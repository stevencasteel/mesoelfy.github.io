import { useState, useEffect } from 'react';
import { useRunStore } from '@/engine/run/useRunStore';
import { VideoPlaylistService, VideoDef } from '../molecules/VideoPlaylistService';

const RETUNE_MS = 700;
const MIN_CYCLE_MS = 9000;

/** Drives one HOLO_COMM channel: which video it shows, and a brief `isRetuning` flag when that changes. */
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
      // Hold the picture during a fight: nothing should change in the corner of the eye but the enemy
      if (!isFirst && useRunStore.getState().phase === 'playing') {
        cycleTimer = setTimeout(() => swap(false), MIN_CYCLE_MS);
        return;
      }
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
      cycleTimer = setTimeout(() => swap(false), MIN_CYCLE_MS + slotIndex * 2300);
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
