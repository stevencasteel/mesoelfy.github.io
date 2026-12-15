import { useEffect, useState } from 'react';
import { AudioSystem } from '@/engine/audio/AudioSystem';

const LOGO_MARK = '/assets/ui/logo_mark.svg';

const PHASE_LABELS = ['HANDSHAKE', 'LINK_UP', 'MOUNTING', 'SIGNAL_CORRUPTED', 'INJECTING_PAYLOAD', 'UPLINK_STABLE', 'CAUTION_ADVISED'];

const pad = (n: number) => n.toString().padStart(2, '0');
const formatClock = (d: Date) =>
  `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} // ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Client-only ticking clock (the boot screen never renders on the server). */
const BootClock = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="tabular-nums">{formatClock(now)}</span>;
};

interface BootTopBarProps {
  step: number;
  /** Lines fully typed — the phase counter only advances once a phase has actually printed. */
  completed: number;
  total: number;
  accent: string;
  compact?: boolean;
  onSkip: () => void;
}

export const BootTopBar = ({ step, completed, total, accent, compact = false, onSkip }: BootTopBarProps) => (
  <div className="absolute top-0 left-0 right-0 h-[52px] flex items-center justify-between px-10 border-b" style={{ borderColor: `${accent}33`, background: 'linear-gradient(to bottom, rgba(0,0,0,0.92), rgba(0,0,0,0.55))', transition: 'border-color 0.4s ease' }}>
    <div className="flex items-center gap-3.5">
      <span
        aria-hidden="true"
        className="block w-[30px] h-[24px]"
        style={{
          backgroundColor: accent,
          maskImage: `url('${LOGO_MARK}')`, WebkitMaskImage: `url('${LOGO_MARK}')`,
          maskSize: 'contain', WebkitMaskSize: 'contain',
          maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat',
          maskPosition: 'center', WebkitMaskPosition: 'center',
          filter: `drop-shadow(0 0 6px ${accent})`,
          transition: 'background-color 0.4s ease',
        }}
      />
      <div className="flex flex-col leading-none">
        <span className="font-header font-black text-[17px] tracking-[0.18em] text-white">MESOELFY_OS</span>
        <span className="font-tech text-[10px] tracking-[0.22em] text-gray-400 mt-1">BIOS v4.2.0 // NODE 0x7F3A</span>
      </div>
    </div>

    {!compact && (
      <div className="flex items-center gap-2.5 font-tech text-[12px] tracking-[0.2em] text-gray-300">
        <span className="w-2 h-2 rotate-45" style={{ background: accent, boxShadow: `0 0 8px ${accent}`, transition: 'background-color 0.4s ease' }} />
        <span className="tabular-nums">BOOT_PHASE {Math.min(completed, total)}/{total}</span>
        <span className="text-gray-600">//</span>
        <span className="font-bold" style={{ color: accent, transition: 'color 0.4s ease' }}>
          {completed >= total ? 'READY' : PHASE_LABELS[step] ?? 'BOOTING'}
        </span>
      </div>
    )}

    <div className="flex items-center gap-5">
      {!compact && (
        <span className="font-tech text-[12px] tracking-[0.14em] text-gray-400">
          <BootClock />
        </span>
      )}
      <button
        type="button"
        onClick={onSkip}
        onMouseEnter={() => AudioSystem.playHover()}
        aria-label="Skip boot sequence and launch system"
        className="px-3.5 py-1.5 bg-black/90 border border-primary-green/60 text-primary-green-light hover:bg-primary-green hover:text-black font-tech text-[12px] font-bold tracking-[0.18em] uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
      >
        SKIP [ENTER]
      </button>
    </div>
  </div>
);
