import { useState, useEffect, useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import { ExternalLink, WifiOff, SignalHigh } from 'lucide-react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { clsx } from 'clsx';
import { useHoloCycler } from '@/ui/kit/hooks/useHoloCycler';
import { PanelId } from '@/engine/config/PanelConfig';

const SPECTRUM_BARS = [
  { x: 10, minH: 10, maxH: 48, dur: '1.35s', color: '#78F654' },
  { x: 22, minH: 18, maxH: 64, dur: '1.15s', color: '#78F654' },
  { x: 34, minH: 14, maxH: 74, dur: '1.60s', color: '#00F0FF' },
  { x: 46, minH: 22, maxH: 82, dur: '1.05s', color: '#78F654' },
  { x: 58, minH: 12, maxH: 60, dur: '1.45s', color: '#78F654' },
  { x: 70, minH: 26, maxH: 88, dur: '0.95s', color: '#00F0FF' },
  { x: 82, minH: 16, maxH: 72, dur: '1.50s', color: '#9DF57F' },
  { x: 94, minH: 20, maxH: 80, dur: '1.20s', color: '#78F654' },
  { x: 106, minH: 12, maxH: 56, dur: '1.70s', color: '#00F0FF' },
  { x: 118, minH: 24, maxH: 86, dur: '1.10s', color: '#78F654' },
  { x: 130, minH: 18, maxH: 68, dur: '1.30s', color: '#9DF57F' },
  { x: 142, minH: 28, maxH: 90, dur: '1.00s', color: '#00F0FF' },
  { x: 154, minH: 14, maxH: 62, dur: '1.55s', color: '#78F654' },
  { x: 166, minH: 20, maxH: 76, dur: '1.25s', color: '#78F654' },
  { x: 178, minH: 10, maxH: 52, dur: '1.40s', color: '#00F0FF' },
  { x: 190, minH: 16, maxH: 66, dur: '1.18s', color: '#78F654' },
  { x: 202, minH: 12, maxH: 46, dur: '1.65s', color: '#9DF57F' },
  { x: 214, minH: 8, maxH: 38, dur: '1.48s', color: '#78F654' },
];

/**
 * Combat ground layer: while combat is live (<html data-meso-combat="live">) the feed micro-labels
 * are deliberately HIDDEN instead of being left half-visible under the scrim; the scopes stay as
 * dim texture. Hovering a feed brings them back.
 */
const COMBAT_HIDE = '[html[data-meso-combat=live]_&]:opacity-0 group-hover/video:!opacity-100 transition-opacity';

const computeTelemetryHash = (videoId: string | null): string => {
  if (!videoId) return 'A7F2C90E';
  let hash = 0x811c9dc5;
  for (let i = 0; i < videoId.length; i++) {
    hash ^= videoId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
};

const StaticOverlay = ({
  label,
  icon: Icon,
  color = 'text-primary-green',
  animate = false,
}: {
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  color?: string;
  animate?: boolean;
}) => (
  <div className="absolute inset-0 z-[50] bg-[#040807] flex flex-col items-center justify-center overflow-hidden w-full h-full">
    <div className="absolute inset-0 cyber-static-noise opacity-30 mix-blend-screen pointer-events-none" />
    <div
      className={clsx(
        'relative z-10 font-tech font-bold text-[12px] tracking-[0.12em] bg-black/85 px-2.5 py-1 flex items-center gap-2 border border-current',
        color,
        animate && 'animate-pulse'
      )}
    >
      <Icon size={14} />
      <span>{label}</span>
    </div>
  </div>
);

const SignalScopeFeed = ({ videoId, still }: { videoId: string | null; still: boolean }) => (
  <div className="absolute inset-0 bg-[#040807] overflow-hidden select-none pointer-events-none">
    <svg
      viewBox="0 0 240 135"
      preserveAspectRatio="none"
      className="w-full h-full"
      aria-hidden="true"
    >
      <defs>
        <pattern id="crt-grid-cam1" width="20" height="20" patternUnits="userSpaceOnUse">
          <path
            d="M 20 0 L 0 0 0 20"
            fill="none"
            stroke="rgba(27, 185, 48, 0.16)"
            strokeWidth="0.6"
          />
        </pattern>
        <linearGradient id="scope-glow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#78F654" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#040807" stopOpacity="0" />
        </linearGradient>
        <clipPath id="scope-clip">
          <rect x="0" y="18" width="240" height="100" />
        </clipPath>
      </defs>

      <rect width="240" height="135" fill="#040807" />
      <rect width="240" height="135" fill="url(#crt-grid-cam1)" />
      <line x1="0" y1="68" x2="240" y2="68" stroke="rgba(120, 246, 84, 0.28)" strokeWidth="0.7" strokeDasharray="3 3" />
      <line x1="120" y1="16" x2="120" y2="120" stroke="rgba(0, 240, 255, 0.16)" strokeWidth="0.6" />

      <g clipPath="url(#scope-clip)">
        {/* Secondary cyan harmonic carrier */}
        <g>
          <path
            d="M 0 68 Q 15 44, 30 68 T 60 68 T 90 68 T 120 68 T 150 68 T 180 68 T 210 68 T 240 68 T 270 68 T 300 68 T 330 68 T 360 68"
            fill="none"
            stroke="#00F0FF"
            strokeWidth="1.2"
            strokeOpacity="0.68"
          />
          {!still && (
            <animateTransform
              attributeName="transform"
              type="translate"
              from="0 0"
              to="-60 0"
              dur="2.4s"
              repeatCount="indefinite"
            />
          )}
        </g>

        {/* Primary neon-emerald waveform */}
        <g>
          <path
            d="M 0 68 C 12 34, 24 34, 36 68 C 48 102, 60 102, 72 68 C 84 48, 96 48, 108 68 C 120 88, 132 88, 144 68 C 156 34, 168 34, 180 68 C 192 102, 204 102, 216 68 C 228 48, 240 48, 252 68 C 264 88, 276 88, 288 68 C 300 34, 312 34, 324 68 C 336 102, 348 102, 360 68 C 372 48, 384 48, 396 68"
            fill="none"
            stroke="#78F654"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          {!still && (
            <animateTransform
              attributeName="transform"
              type="translate"
              from="0 0"
              to="-144 0"
              dur="3.1s"
              repeatCount="indefinite"
            />
          )}
        </g>
      </g>

      {/* Signal lock crosshair reticle */}
      <circle cx="120" cy="68" r="14" fill="none" stroke="rgba(120, 246, 84, 0.32)" strokeWidth="0.8" />
      <circle cx="120" cy="68" r="2.2" fill="#78F654">
        {!still && <animate attributeName="opacity" values="1;0.35;1" dur="1.4s" repeatCount="indefinite" />}
      </circle>
    </svg>

    <div className={clsx('absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10.5px] font-tech font-bold tracking-[0.08em] text-[#9CFF7E]', COMBAT_HIDE)}>
      <span className="bg-black/80 px-1.5 py-0.5 border border-primary-green-dim/40">
        CH-01 // 60Hz // ENCRYPTED
      </span>
      <span className="text-service-cyan bg-black/80 px-1.5 py-0.5">LOCK</span>
    </div>
    <div className={clsx('absolute bottom-1.5 left-1.5 text-[10px] font-tech font-bold tracking-[0.08em] text-gray-200 bg-black/80 px-1.5 py-0.5', COMBAT_HIDE)}>
      SIG:{videoId ? videoId.slice(0, 6).toUpperCase() : 'SYNC01'}
    </div>
  </div>
);

const RadarSweepFeed = ({ videoId, still }: { videoId: string | null; still: boolean }) => (
  <div className="absolute inset-0 bg-[#040807] overflow-hidden select-none pointer-events-none flex items-center justify-center">
    {/* Subtle coordinate backdrop */}
    <div
      className="absolute inset-0 opacity-25"
      style={{
        backgroundImage:
          'linear-gradient(rgba(27,185,48,0.22) 1px, transparent 1px), linear-gradient(90deg, rgba(27,185,48,0.22) 1px, transparent 1px)',
        backgroundSize: '18px 18px',
      }}
    />

    {/* Radar scope disc */}
    <div className="relative w-[128px] h-[128px] rounded-full border border-primary-green/40 bg-[#020A07]/90 overflow-hidden shadow-[0_0_16px_rgba(120,246,84,0.16)]">
      {/* Rotating conic sweep */}
      <div
        className={clsx('absolute inset-0 rounded-full', !still && 'animate-spin')}
        style={{
          animationDuration: '4.2s',
          background:
            'conic-gradient(from 0deg, rgba(120, 246, 84, 0.42) 0deg, rgba(0, 240, 255, 0.16) 34deg, transparent 78deg)',
        }}
      />

      {/* Vector rings, crosshairs & blips */}
      <svg viewBox="0 0 100 100" className="relative z-10 w-full h-full" aria-hidden="true">
        <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(120,246,84,0.28)" strokeWidth="0.8" />
        <circle cx="50" cy="50" r="32" fill="none" stroke="rgba(120,246,84,0.24)" strokeWidth="0.7" strokeDasharray="2 2" />
        <circle cx="50" cy="50" r="17" fill="none" stroke="rgba(0,240,255,0.28)" strokeWidth="0.7" />
        <line x1="50" y1="2" x2="50" y2="98" stroke="rgba(120,246,84,0.24)" strokeWidth="0.6" />
        <line x1="2" y1="50" x2="98" y2="50" stroke="rgba(120,246,84,0.24)" strokeWidth="0.6" />
        <circle cx="50" cy="50" r="2" fill="#78F654" />

        {/* Radar blips */}
        <circle cx="69" cy="31" r="2.4" fill="#78F654">
          {!still && <animate attributeName="opacity" values="0.3;1;0.3" dur="2.1s" repeatCount="indefinite" />}
        </circle>
        <circle cx="69" cy="31" r="5" fill="none" stroke="#78F654" strokeWidth="0.7">
          {!still && <animate attributeName="r" values="2;7" dur="2.1s" repeatCount="indefinite" />}
          {!still && <animate attributeName="opacity" values="0.9;0" dur="2.1s" repeatCount="indefinite" />}
        </circle>

        <circle cx="33" cy="64" r="2.2" fill="#00F0FF">
          {!still && <animate attributeName="opacity" values="1;0.35;1" dur="2.8s" repeatCount="indefinite" />}
        </circle>

        {/* Hostile contact: red (Round 4 grammar: no gold / yellow outside the mitosis enemy) */}
        <circle cx="63" cy="67" r="2" fill="#FF3B30">
          {!still && <animate attributeName="opacity" values="0.35;1;0.35" dur="1.9s" repeatCount="indefinite" />}
        </circle>
      </svg>
    </div>

    <div className={clsx('absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10.5px] font-tech font-bold tracking-[0.08em] text-service-cyan', COMBAT_HIDE)}>
      <span className="bg-black/80 px-1.5 py-0.5 border border-service-cyan/40">
        RADAR_SWEEP // 360°
      </span>
      <span className="text-[#9CFF7E] bg-black/80 px-1.5 py-0.5">3_BLIPS</span>
    </div>
    <div className={clsx('absolute bottom-1.5 left-1.5 text-[10px] font-tech font-bold tracking-[0.08em] text-gray-200 bg-black/80 px-1.5 py-0.5', COMBAT_HIDE)}>
      TRK:{videoId ?? 'ACQUIRING'}
    </div>
  </div>
);

const SpectrumLinkFeed = ({ videoId, still }: { videoId: string | null; still: boolean }) => {
  const telemetryHash = useMemo(() => computeTelemetryHash(videoId), [videoId]);

  return (
    <div className="absolute inset-0 bg-[#040807] overflow-hidden select-none pointer-events-none">
      <svg
        viewBox="0 0 232 128"
        preserveAspectRatio="none"
        className="w-full h-full"
        aria-hidden="true"
      >
        <rect width="232" height="128" fill="#040807" />
        {/* Horizontal dB reference lines */}
        <line x1="6" y1="30" x2="226" y2="30" stroke="rgba(27,185,48,0.16)" strokeWidth="0.6" strokeDasharray="2 3" />
        <line x1="6" y1="54" x2="226" y2="54" stroke="rgba(27,185,48,0.16)" strokeWidth="0.6" strokeDasharray="2 3" />
        <line x1="6" y1="78" x2="226" y2="78" stroke="rgba(27,185,48,0.16)" strokeWidth="0.6" strokeDasharray="2 3" />
        <line x1="6" y1="104" x2="226" y2="104" stroke="rgba(120,246,84,0.35)" strokeWidth="0.8" />

        {SPECTRUM_BARS.map((bar, idx) => {
          const baseBottom = 104;
          const minY = baseBottom - bar.minH;
          const maxY = baseBottom - bar.maxH;
          const midH = Math.round((bar.minH + bar.maxH) * 0.55);
          const midY = baseBottom - midH;

          return (
            <g key={idx}>
              <rect
                x={bar.x}
                y={midY}
                width="7"
                height={midH}
                rx="1"
                fill={bar.color}
                fillOpacity="0.85"
              >
                {!still && (
                  <animate
                    attributeName="height"
                    values={`${bar.minH};${bar.maxH};${midH};${bar.minH}`}
                    dur={bar.dur}
                    repeatCount="indefinite"
                  />
                )}
                {!still && (
                  <animate
                    attributeName="y"
                    values={`${minY};${maxY};${midY};${minY}`}
                    dur={bar.dur}
                    repeatCount="indefinite"
                  />
                )}
              </rect>
              <rect
                x={bar.x}
                y={Math.max(18, maxY - 4)}
                width="7"
                height="2"
                fill="#FFFFFF"
                fillOpacity="0.55"
              />
            </g>
          );
        })}
      </svg>

      <div className={clsx('absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10.5px] font-tech font-bold tracking-[0.08em]', COMBAT_HIDE)}>
        <span className="bg-black/80 px-1.5 py-0.5 border border-primary-green-dim/40 text-[#9CFF7E]">
          SPECTRUM // 0x{telemetryHash}
        </span>
        <span className="inline-flex items-center gap-1.5 bg-black/80 px-1.5 py-0.5 text-[#9DF57F]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#78F654] animate-pulse" />
          UPLINK_LIVE
        </span>
      </div>
      <div className={clsx('absolute bottom-1.5 left-1.5 text-[10px] font-tech font-bold tracking-[0.08em] text-service-cyan bg-black/80 px-1.5 py-0.5', COMBAT_HIDE)}>
        FFT:256 // -12dB
      </div>
    </div>
  );
};

const SLOT_LABELS = ['SIGNAL_SCOPE', 'RADAR_SWEEP', 'SPECTRUM_LINK'] as const;

const SLOT_ASPECT = 'aspect-[1.95/1]';

const VideoSlot = ({ slotIndex, canMount }: { slotIndex: number; canMount: boolean }) => {
  const panelState = useGameStore((state) => state.panels[PanelId.VIDEO]);
  const isDead = panelState ? panelState.isDestroyed || panelState.health <= 0 : false;
  const graphicsMode = useStore((state) => state.graphicsMode);
  const reducedMotion = useReducedMotion() ?? false;
  // POTATO / reduced motion keep the procedural feeds visible, just frozen.
  const still = graphicsMode === 'POTATO' || reducedMotion;
  const { videoId, isRetuning } = useHoloCycler(slotIndex, canMount && !isDead);

  if (isDead) {
    return (
      <div className={clsx('relative w-full min-h-[120px] md:min-h-0 border border-[#FF3B30]/40 bg-[#040807]', SLOT_ASPECT)}>
        <StaticOverlay label="SIGNAL_LOST" icon={WifiOff} color="text-[#FF5A4F]" animate />
      </div>
    );
  }
  if (!canMount) {
    return (
      <div className={clsx('relative w-full min-h-[120px] md:min-h-0 border border-primary-green/25 bg-[#040807]', SLOT_ASPECT)}>
        <div className="absolute inset-0 flex items-center justify-center text-[11px] font-tech font-bold tracking-[0.14em] text-primary-green-light/80 animate-pulse">
          LINKING CAM_0{slotIndex + 1}…
        </div>
      </div>
    );
  }

  return (
    <div
      className={clsx(
        'relative w-full min-h-[120px] md:min-h-0 border border-primary-green-dim/40 bg-[#040807] overflow-hidden group/video hover:border-primary-green-light hover:shadow-[0_0_15px_rgba(120,246,84,0.3)] transition-all',
        SLOT_ASPECT
      )}
      onMouseEnter={(e) => AudioSystem.playHover(getPan(e))}
    >
      <div className="absolute inset-0 z-10">
        {slotIndex === 0 && <SignalScopeFeed videoId={videoId} still={still} />}
        {slotIndex === 1 && <RadarSweepFeed videoId={videoId} still={still} />}
        {slotIndex === 2 && <SpectrumLinkFeed videoId={videoId} still={still} />}
      </div>

      {/* Subtle CRT scanlines & vignette */}
      <div className="absolute inset-0 z-30 pointer-events-none bg-[linear-gradient(rgba(0,0,0,0)_50%,rgba(0,0,0,0.22)_50%)] bg-[length:100%_3px] shadow-[inset_0_0_18px_rgba(0,0,0,0.55)]" />

      {/* Source rotation: brief non-blocking glitch accent (the feed stays live underneath) */}
      {isRetuning && (
        <div className="absolute inset-0 z-[35] pointer-events-none">
          <div className="absolute inset-x-0 top-[38%] h-[14%] bg-primary-green/15 mix-blend-screen border-y border-primary-green/40" />
          <span className={clsx('absolute top-1.5 right-1.5 text-[10.5px] font-tech font-bold tracking-[0.1em] text-service-cyan bg-black/85 px-1.5 py-0.5 border border-service-cyan/50', COMBAT_HIDE)}>
            RETUNE // CH_0{slotIndex + 1}
          </span>
        </div>
      )}

      {/* Hover external-link CTA */}
      <div className="absolute inset-0 z-40 transition-opacity duration-300 flex items-center justify-center pointer-events-none opacity-0 group-hover/video:opacity-100 bg-black/55">
        <div className="flex items-center gap-2 text-primary-green-light font-mono font-bold text-xs bg-black/85 px-3 py-1 border border-primary-green-light rounded-sm pointer-events-auto shadow-[0_0_10px_rgba(120,246,84,0.3)]">
          <span>OPEN_SOURCE</span>
          <ExternalLink size={12} />
        </div>
      </div>

      {videoId && (
        <a
          href={`https://www.youtube.com/watch?v=${videoId}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open Holo-comm source feed ${slotIndex + 1} (${SLOT_LABELS[slotIndex] ?? 'FEED'}) on YouTube`}
          className="absolute inset-0 z-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-green-light"
          onClick={(e) => AudioSystem.playClick(getPan(e))}
        />
      )}

      <div className={clsx('absolute bottom-1.5 right-1.5 z-[60] text-[10.5px] font-tech font-bold tracking-[0.08em] text-primary-green-light bg-black/85 px-1.5 py-0.5 border border-primary-green-dim/40 pointer-events-none group-hover/video:text-white group-hover/video:border-primary-green-light/60 flex items-center gap-1', COMBAT_HIDE)}>
        <SignalHigh size={10} /> CAM_0{slotIndex + 1}
      </div>
    </div>
  );
};

export const HoloCommLog = () => {
  const bootState = useStore((s) => s.bootState);
  const [mountStage, setMountStage] = useState(0);

  useEffect(() => {
    if (bootState !== 'active') return;
    const t1 = setTimeout(() => setMountStage(1), 60);
    const t2 = setTimeout(() => setMountStage(2), 180);
    const t3 = setTimeout(() => setMountStage(3), 300);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [bootState]);

  const activeStage = bootState === 'active' ? mountStage : 0;

  return (
    <div className="flex flex-col gap-2 p-1 h-full">
      <VideoSlot slotIndex={0} canMount={activeStage >= 1} />
      <VideoSlot slotIndex={1} canMount={activeStage >= 2} />
      <VideoSlot slotIndex={2} canMount={activeStage >= 3} />
    </div>
  );
};

