import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useStore } from '@/engine/state/global/useStore';
import { useRunStore } from '@/engine/run/useRunStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { useHoloCycler } from '@/ui/kit/hooks/useHoloCycler';

const SLOTS = [0, 1, 2] as const;
/** Resting on a channel this long starts its video. */
const PREVIEW_DELAY_MS = 350;

const BARS = Array.from({ length: 22 }, (_, i) => ({
  low: 0.12 + ((i * 37) % 23) / 100,
  high: 0.45 + ((i * 53) % 55) / 100,
  seconds: 0.9 + ((i * 29) % 80) / 100,
}));

/** What a channel shows before (or without) a picture. Transforms only, so it costs the page nothing. */
const Carrier = ({ slot }: { slot: number }) => {
  if (slot === 0)
    return (
      <svg className="holo-wave" viewBox="0 0 480 80" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 40C20 8 40 8 60 40S100 72 120 40 160 8 180 40 220 72 240 40 280 8 300 40 340 72 360 40 400 8 420 40 460 72 480 40" />
      </svg>
    );
  if (slot === 1) return <div className="holo-radar" aria-hidden="true"><i /></div>;
  return (
    <div className="holo-bars" aria-hidden="true">
      {BARS.map((b, i) => (
        <i key={i} style={{ '--lo': b.low, '--hi': b.high, animationDuration: `${b.seconds}s` } as React.CSSProperties} />
      ))}
    </div>
  );
};

const Channel = ({ slot, on }: { slot: number; on: boolean }) => {
  const { videoId, isRetuning } = useHoloCycler(slot, on);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const potato = useStore((s) => s.graphicsMode === 'POTATO');

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPreview(false);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <a
      className="holo"
      data-retune={isRetuning ? 1 : 0}
      href={videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Channel ${slot + 1}: watch on YouTube`}
      onMouseEnter={(e) => {
        AudioSystem.playHover(getPan(e));
        // Never mid-fight: a video player is the last thing the frame budget needs
        const live = useRunStore.getState().phase === 'playing';
        if (!live && !potato) timer.current = setTimeout(() => setPreview(true), PREVIEW_DELAY_MS);
      }}
      onMouseLeave={stop}
      onClick={(e) => AudioSystem.playClick(getPan(e))}
    >
      <Carrier slot={slot} />
      {videoId && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={videoId}
          src={`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`}
          alt=""
          decoding="async"
          data-loaded={loadedId === videoId ? 1 : 0}
          onLoad={() => setLoadedId(videoId)}
        />
      )}
      {preview && videoId && (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&controls=0&modestbranding=1&playsinline=1&loop=1&playlist=${videoId}`}
          title={`Channel ${slot + 1} preview`}
          allow="autoplay"
          tabIndex={-1}
        />
      )}
      <span className="holo-tag">
        CAM_0{slot + 1} <ExternalLink size={11} aria-hidden="true" />
      </span>
    </a>
  );
};

/** HOLO_COMM: three channels cycling through the videos. Point at one to watch, click to open it. */
export const HoloCommLog = () => {
  const on = useStore((s) => s.bootState === 'active');
  return (
    <div className="flex flex-col gap-1.5 p-2 h-full min-h-0">
      {SLOTS.map((slot) => (
        <Channel key={slot} slot={slot} on={on} />
      ))}
    </div>
  );
};
