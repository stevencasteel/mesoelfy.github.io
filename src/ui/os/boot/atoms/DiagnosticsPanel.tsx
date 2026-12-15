import { CSSProperties } from 'react';
import { clsx } from 'clsx';
import { useStore } from '@/engine/state/global/useStore';
import { DIAGNOSTIC_ROWS, threatPhaseForStep } from '../data/bootContent';
import { BootPanelFrame } from './BootPanelFrame';

const SEGMENTS = 'repeating-linear-gradient(90deg, currentColor 0 7px, transparent 7px 9px)';

const BarRow = ({ label, detail, fill, delay, color, status, statusClass }: {
  label: string; detail: string; fill: number; delay: number; color: string; status: string; statusClass: string;
}) => (
  <div className="grid grid-cols-[112px_1fr_52px] items-center gap-3 h-[26px]">
    <div className="flex flex-col leading-none min-w-0">
      <span className="font-tech font-bold text-[12px] tracking-[0.08em] text-gray-100 truncate">{label}</span>
      <span className="font-tech text-[10px] tracking-wide text-gray-400 truncate mt-[3px]">{detail}</span>
    </div>
    <div className="relative h-[10px] bg-white/[0.06] overflow-hidden">
      <div
        className="boot-bar-fill absolute inset-0"
        style={{ color, backgroundImage: SEGMENTS, '--boot-fill': fill, animationDelay: `${delay}s` } as CSSProperties}
      />
    </div>
    <span
      className={clsx('boot-fade-in font-tech font-bold text-[11px] tracking-[0.12em] text-right', statusClass)}
      style={{ animationDelay: `${delay + 0.65}s` }}
    >
      {status}
    </span>
  </div>
);

export const DiagnosticsPanel = ({ step, accent }: { step: number; accent: string }) => {
  const graphicsMode = useStore((s) => s.graphicsMode);
  const phase = threatPhaseForStep(step);

  const firewall =
    phase === 'hostile'
      ? { status: 'BREACH', cls: 'text-critical-red boot-blink', color: '#FF003C', fill: 0.27 }
      : phase === 'bypass'
        ? { status: 'BYPASS', cls: 'text-latent-purple-light', color: '#BC86BA', fill: 0.58 }
        : phase === 'clear'
          ? { status: 'OWNED', cls: 'text-primary-green-light', color: '#78F654', fill: 1 }
          : { status: 'SCAN', cls: 'text-alert-yellow', color: '#eae747', fill: 0.42 };

  return (
    <BootPanelFrame title="SYS_DIAGNOSTICS" accent={accent} right={<span><span className="text-primary-green-light">POST</span> // 8 CHECKS</span>} className="h-[262px]" bodyClassName="px-3.5 py-2.5 flex flex-col justify-between" delay={0.05}>
      {DIAGNOSTIC_ROWS.map((row) => {
        const isGpu = row.label === 'GPU_PIPELINE';
        return (
          <BarRow
            key={row.label}
            label={row.label}
            detail={isGpu ? (graphicsMode === 'POTATO' ? 'POTATO // 30FPS' : 'HIGH_VOLTAGE') : row.detail}
            fill={row.fill}
            delay={row.delay}
            color="#78F654"
            status={row.fill >= 1 ? 'OK' : `${Math.round(row.fill * 100)}%`}
            statusClass="text-primary-green-light"
          />
        );
      })}
      <div className="grid grid-cols-[112px_1fr_52px] items-center gap-3 h-[26px]">
        <div className="flex flex-col leading-none min-w-0">
          <span className="font-tech font-bold text-[12px] tracking-[0.08em] text-gray-100">SENTINEL_FW</span>
          <span className="font-tech text-[10px] tracking-wide text-gray-400 mt-[3px]">ICE // TRACE</span>
        </div>
        <div className="relative h-[10px] bg-white/[0.06] overflow-hidden">
          <div
            className="absolute inset-0 origin-left"
            style={{ color: firewall.color, backgroundImage: SEGMENTS, transform: `scaleX(${firewall.fill})`, transition: 'transform 0.5s cubic-bezier(0.2,0.8,0.2,1), color 0.3s ease' }}
          />
        </div>
        <span className={clsx('font-tech font-bold text-[11px] tracking-[0.12em] text-right', firewall.cls)}>{firewall.status}</span>
      </div>
    </BootPanelFrame>
  );
};
