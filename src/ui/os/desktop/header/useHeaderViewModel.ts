import { useState, useRef, useEffect } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { useHeartbeat } from '@/ui/sim/hooks/useHeartbeat';

/**
 * Coarse integrity buckets. The header only re-renders when the bucket changes; the exact
 * numeric readout + bar width are written straight to the DOM on every engine update.
 * 0: failure (<=0) | 1: severe (<25) | 2: critical (<30) | 3: danger (<50) | 4: warning (<60) | 5: nominal
 */
const toIntegrityBucket = (val: number): number => {
  if (val <= 0) return 0;
  if (val < 25) return 1;
  if (val < 30) return 2;
  if (val < 50) return 3;
  if (val < 60) return 4;
  return 5;
};

export const useHeaderViewModel = () => {
  const audioSettings = useStore((s) => s.audioSettings);
  const toggleMaster = useStore((s) => s.toggleMaster);
  const toggleMusic = useStore((s) => s.toggleMusic);
  const toggleSfx = useStore((s) => s.toggleSfx);
  const toggleAmbience = useStore((s) => s.toggleAmbience);
  const toggleSettings = useStore((s) => s.toggleSettings);
  const isPlaying = useGameStore(state => state.isPlaying);
  const isZenMode = useGameStore(state => state.isZenMode);

  const scoreRef = useRef<HTMLSpanElement>(null);
  const integrityRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [integrityBucket, setIntegrityBucket] = useState(5);
  const zenRef = useRef(isZenMode);

  useEffect(() => {
    zenRef.current = isZenMode;
  }, [isZenMode]);

  useGameStream('SCORE', (v) => {
      if (scoreRef.current) scoreRef.current.textContent = Math.floor(v).toString().padStart(4, '0');
  });

  useGameStream('SYSTEM_INTEGRITY', (val) => {
      const clamped = Math.max(0, Math.min(100, val));
      if (barRef.current) barRef.current.style.width = `${clamped}%`;
      const bucket = toIntegrityBucket(clamped);
      setIntegrityBucket((prev) => (prev === bucket ? prev : bucket));
      if (!zenRef.current && integrityRef.current) {
          integrityRef.current.textContent = `${Math.floor(clamped)}%`;
      }
  });

  const [mounted, setMounted] = useState(false);
  const [isOverdriveActive, setIsOverdriveActive] = useState(false);
  useEffect(() => setMounted(true), []);

  useGameStream('OVERDRIVE_ACTIVE', (val) => {
    const active = val > 0;
    setIsOverdriveActive((prev) => (prev === active ? prev : active));
  });

  const isGameOver = integrityBucket === 0;
  const isCritical = integrityBucket <= 2;
  const isWarning = integrityBucket <= 4;
  /** 0 = calm, 1 = integrity < 50 (alarm), 2 = integrity < 25 (severe alarm). Off on game over / zen. */
  const dangerLevel = isZenMode || isGameOver ? 0 : integrityBucket <= 1 ? 2 : integrityBucket <= 3 ? 1 : 0;

  let statusColor = "text-primary-green";
  if (isZenMode) statusColor = "text-purple-300";
  else if (isCritical) statusColor = "text-critical-red";
  else if (isWarning) statusColor = "text-damage-coral";

  const borderColor = isZenMode
    ? "border-purple-500/30"
    : isOverdriveActive
      ? "border-[#00F0FF]/50"
      : "border-white/10";
  const heartbeatControls = useHeartbeat();
  const slowTransition = "transition-colors duration-[2000ms]";

  return {
    mounted,
    audioSettings, toggleMaster, toggleMusic, toggleSfx, toggleAmbience, toggleSettings,
    isPlaying, isZenMode, isCritical, isWarning, isGameOver, isOverdriveActive, dangerLevel,
    statusColor, borderColor, heartbeatControls, slowTransition,
    scoreRef, integrityRef, barRef
  };
};
