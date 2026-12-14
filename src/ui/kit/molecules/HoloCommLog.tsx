import { useState, useEffect, useMemo } from 'react';
import { ExternalLink, Radio, WifiOff, BatteryWarning, SignalHigh } from 'lucide-react';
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
  { x: 82, minH: 16, maxH: 72, dur: '1.50s', color: '#B8FF00' },
  { x: 94, minH: 20, maxH: 80, dur: '1.20s', color: '#78F654' },
  { x: 106, minH: 12, maxH: 56, dur: '1.70s', color: '#00F0FF' },
  { x: 118, minH: 24, maxH: 86, dur: '1.10s', color: '#78F654' },
  { x: 130, minH: 18, maxH: 68, dur: '1.30s', color: '#B8FF00' },
  { x: 142, minH: 28, maxH: 90, dur: '1.00s', color: '#00F0FF' },
  { x: 154, minH: 14, maxH: 62, dur: '1.55s', color: '#78F654' },
  { x: 166, minH: 20, maxH: 76, dur: '1.25s', color: '#78F654' },
  { x: 178, minH: 10, maxH: 52, dur: '1.40s', color: '#00F0FF' },
  { x: 190, minH: 16, maxH: 66, dur: '1.18s', color: '#78F654' },
  { x: 202, minH: 12, maxH: 46, dur: '1.65s', color: '#B8FF00' },
  { x: 214, minH: 8, maxH: 38, dur: '1.48s', color: '#78F654' },
];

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
        'relative z-10 font-mono text-[10px] bg-black/85 px-2 py-1 flex items-center gap-2 border border-current',
        color,
        animate && 'animate-pulse'
      )}
    >
      <Icon size={12} />
      <span>{label}</span>
    </div>
  </div>
);

const SignalScopeFeed = ({ videoId }: { videoId: string | null }) => (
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
          <animateTransform
            attributeName="transform"
            type="translate"
            from="0 0"
            to="-60 0"
            dur="2.4s"
            repeatCount="indefinite"
          />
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
          <animateTransform
            attributeName="transform"
            type="translate"
            from="0 0"
            to="-144 0"
            dur="3.1s"
            repeatCount="indefinite"
          />
        </g>
      </g>

      {/* Signal lock crosshair reticle */}
      <circle cx="120" cy="68" r="14" fill="none" stroke="rgba(120, 246, 84, 0.32)" strokeWidth="0.8" />
      <circle cx="120" cy="68" r="2.2" fill="#78F654">
        <animate attributeName="opacity" values="1;0.35;1" dur="1.4s" repeatCount="indefinite" />
      </circle>
    </svg>

    <div className="absolute top-1 left-1.5 right-1.5 flex items-center justify-between text-[7.5px] font-mono tracking-wider text-[#78F654]/90">
      <span className="bg-black/75 px-1 py-0.5 border border-primary-green-dim/30">
        CH-01 // 60Hz // ENCRYPTED
      </span>
      <span className="text-service-cyan/85 bg-black/75 px-1 py-0.5">LOCK</span>
    </div>
    <div className="absolute bottom-1 left-1.5 text-[7.5px] font-mono text-primary-green-dim/90 bg-black/75 px-1">
      SIG:{videoId ? videoId.slice(0, 6).toUpperCase() : 'SYNC01'}
    </div>
  </div>
);

const RadarSweepFeed = ({ videoId }: { videoId: string | null }) => (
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
    <div className="relative w-[104px] h-[104px] rounded-full border border-primary-green/35 bg-[#020A07]/90 overflow-hidden shadow-[0_0_16px_rgba(120,246,84,0.16)]">
      {/* Rotating conic sweep */}
      <div
        className="absolute inset-0 rounded-full animate-spin"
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
        <circle cx="69" cy="31" r="2.2" fill="#78F654">
          <animate attributeName="opacity" values="0.2;1;0.2" dur="2.1s" repeatCount="indefinite" />
        </circle>
        <circle cx="69" cy="31" r="5" fill="none" stroke="#78F654" strokeWidth="0.7">
          <animate attributeName="r" values="2;7" dur="2.1s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.9;0" dur="2.1s" repeatCount="indefinite" />
        </circle>

        <circle cx="33" cy="64" r="2" fill="#00F0FF">
          <animate attributeName="opacity" values="1;0.25;1" dur="2.8s" repeatCount="indefinite" />
        </circle>

        <circle cx="63" cy="67" r="1.8" fill="#FFD700">
          <animate attributeName="opacity" values="0.25;1;0.25" dur="1.9s" repeatCount="indefinite" />
        </circle>
      </svg>
    </div>

    <div className="absolute top-1 left-1.5 right-1.5 flex items-center justify-between text-[7.5px] font-mono tracking-wider text-service-cyan/90">
      <span className="bg-black/75 px-1 py-0.5 border border-service-cyan/30">
        RADAR_SWEEP // 360°
      </span>
      <span className="text-[#78F654] bg-black/75 px-1 py-0.5">3_BLIPS</span>
    </div>
    <div className="absolute bottom-1 left-1.5 text-[7.5px] font-mono text-primary-green-dim/95 bg-black/75 px-1">
      TRK:{videoId ?? 'ACQUIRING'}
    </div>
  </div>
);

const SpectrumLinkFeed = ({ videoId }: { videoId: string | null }) => {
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
                fillOpacity="0.72"
              >
                <animate
                  attributeName="height"
                  values={`${bar.minH};${bar.maxH};${midH};${bar.minH}`}
                  dur={bar.dur}
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="y"
                  values={`${minY};${maxY};${midY};${minY}`}
                  dur={bar.dur}
                  repeatCount="indefinite"
                />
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

      <div className="absolute top-1 left-1.5 right-1.5 flex items-center justify-between text-[7.5px] font-mono tracking-wider">
        <span className="bg-black/75 px-1 py-0.5 border border-primary-green-dim/30 text-[#78F654]">
          SPECTRUM // 0x{telemetryHash}
        </span>
        <span className="inline-flex items-center gap-1 bg-black/75 px-1 py-0.5 text-[#B8FF00]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#78F654] animate-pulse" />
          UPLINK_READY
        </span>
      </div>
      <div className="absolute bottom-1 left-1.5 text-[7.5px] font-mono text-service-cyan/85 bg-black/75 px-1">
        FFT:256 // -12dB
      </div>
    </div>
  );
};

const SLOT_LABELS = ['SIGNAL_SCOPE', 'RADAR_SWEEP', 'SPECTRUM_LINK'] as const;

const VideoSlot = ({ slotIndex, canMount }: { slotIndex: number; canMount: boolean }) => {
  const panelState = useGameStore((state) => state.panels[PanelId.VIDEO]);
  const isDead = panelState ? panelState.isDestroyed || panelState.health <= 0 : false;
  const graphicsMode = useStore((state) => state.graphicsMode);
  const isPotato = graphicsMode === 'POTATO';
  const { videoId, isMasked } = useHoloCycler(slotIndex, canMount && !isDead && !isPotato);

  if (isDead) {
    return (
      <div className="relative w-full aspect-video min-h-[140px] md:min-h-0 border border-critical-red/30 bg-[#040807]">
        <StaticOverlay label="SIGNAL_LOST" icon={WifiOff} color="text-critical-red" animate />
      </div>
    );
  }
  if (isPotato) {
    return (
      <div className="relative w-full aspect-video min-h-[140px] md:min-h-0 border border-alert-yellow/30 bg-[#040807]">
        <StaticOverlay label="POWER_SAVE_MODE" icon={BatteryWarning} color="text-alert-yellow" />
      </div>
    );
  }
  if (!canMount) {
    return (
      <div className="relative w-full aspect-video min-h-[140px] md:min-h-0 border border-primary-green/20 bg-[#040807]">
        <div className="absolute inset-0 flex items-center justify-center text-[9px] font-mono text-primary-green/60 animate-pulse">
          INITIALIZING...
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative w-full aspect-video min-h-[140px] md:min-h-0 border border-primary-green-dim/35 bg-[#040807] overflow-hidden group/video hover:border-alert-yellow hover:shadow-[0_0_15px_rgba(234,231,71,0.3)] transition-all"
      onMouseEnter={(e) => AudioSystem.playHover(getPan(e))}
    >
      <div className="absolute inset-0 z-10">
        {slotIndex === 0 && <SignalScopeFeed videoId={videoId} />}
        {slotIndex === 1 && <RadarSweepFeed videoId={videoId} />}
        {slotIndex === 2 && <SpectrumLinkFeed videoId={videoId} />}
      </div>

      {/* Subtle CRT scanline & dark-obsidian vignette */}
      <div className="absolute inset-0 z-30 pointer-events-none bg-[linear-gradient(rgba(0,0,0,0)_50%,rgba(0,0,0,0.28)_50%)] bg-[length:100%_3px] shadow-[inset_0_0_20px_rgba(0,0,0,0.65)]" />

      {/* Uplink mask or hover external-link CTA */}
      <div
        className={clsx(
          'absolute inset-0 z-40 transition-all duration-500 flex items-center justify-center pointer-events-none',
          isMasked
            ? 'opacity-100 bg-[#040807]/85'
            : 'opacity-0 group-hover/video:opacity-100 bg-black/55'
        )}
      >
        {isMasked ? (
          <div className="flex flex-col items-center">
            <Radio className="text-primary-green animate-pulse w-5 h-5 mb-1.5" />
            <span className="text-[9px] font-mono text-primary-green animate-pulse tracking-wider">
              SYNCING_{SLOT_LABELS[slotIndex] ?? 'FEED'}...
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-alert-yellow font-mono font-bold text-xs bg-black/85 px-3 py-1 border border-alert-yellow rounded-sm pointer-events-auto shadow-[0_0_10px_rgba(234,231,71,0.3)]">
            <span>OPEN_SOURCE</span>
            <ExternalLink size={12} />
          </div>
        )}
      </div>

      {videoId && (
        <a
          href={`https://www.youtube.com/watch?v=${videoId}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open Holo-comm source feed ${slotIndex + 1} (${SLOT_LABELS[slotIndex] ?? 'FEED'}) on YouTube`}
          className="absolute inset-0 z-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-alert-yellow"
          onClick={(e) => AudioSystem.playClick(getPan(e))}
        />
      )}

      <div className="absolute bottom-1 right-1 z-[60] text-[8px] text-primary-green font-mono bg-black/85 px-1.5 py-0.5 border border-primary-green-dim/25 pointer-events-none group-hover/video:text-alert-yellow group-hover/video:border-alert-yellow/50 transition-colors flex items-center gap-1">
        <SignalHigh size={8} /> CAM_0{slotIndex + 1}
      </div>
    </div>
  );
};

export const HoloCommLog = () => {
  const bootState = useStore((s) => s.bootState);
  const [mountStage, setMountStage] = useState(0);

  useEffect(() => {
    if (bootState !== 'active') return;
    const t1 = setTimeout(() => setMountStage(1), 100);
    const t2 = setTimeout(() => setMountStage(2), 500);
    const t3 = setTimeout(() => setMountStage(3), 900);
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

