import { CSSProperties } from 'react';
import { clsx } from 'clsx';
import { useStore } from '@/engine/state/global/useStore';
import { DIAGNOSTIC_ROWS, DIAGNOSTIC_CHECK_COUNT, threatPhaseForStep } from '../data/bootContent';
import { BootPanelFrame } from './BootPanelFrame';

const SEGMENTS = 'repeating-linear-gradient(90deg, currentColor 0 7px, transparent 7px 9px)';
const BAR_TRANSITION = 'transform 0.55s cubic-bezier(0.2,0.8,0.2,1), color 0.3s ease';

/** Width of a still-running check's bar (a short "probing" stub). */
const PENDING_FILL = 0.12;

const BarRow = ({ label, detail, fill, color, status, statusClass }: {
  label: string; detail: string; fill: number; color: string; status: string; statusClass: string;
}) => (
  <div className="grid grid-cols-[112px_1fr_52px] items-center gap-3 h-[26px]">
    <div className="flex flex-col leading-none min-w-0">
      <span className="font-tech font-bold text-[12px] tracking-[0.08em] text-gray-100 truncate">{label}</span>
      <span className="font-tech text-[10px] tracking-wide text-gray-400 truncate mt-[3px]">{detail}</span>
    </div>
    <div className="relative h-[10px] bg-white/[0.06] overflow-hidden">
      <div
        className="absolute inset-0 origin-left"
        style={{ color, backgroundImage: SEGMENTS, transform: `scaleX(${fill})`, transition: BAR_TRANSITION } as CSSProperties}
      />
    </div>
    <span className={clsx('font-tech font-bold text-[11px] tracking-[0.12em] text-right', statusClass)}>{status}</span>
  </div>
);

/**
 * POST checklist. Each check passes when the boot line it belongs to has fully typed, so the
 * header count, the bars and the terminal log always describe the same moment.
 */
export const DiagnosticsPanel = ({ step, completed, accent }: { step: number; completed: number; accent: string }) => {
  const graphicsMode = useStore((s) => s.graphicsMode);
  const phase = threatPhaseForStep(step, completed);

  const firewall =
    phase === 'hostile'
      ? { status: 'BREACH', cls: 'text-[#FF3B30] boot-blink', color: '#FF3B30', fill: 0.27 }
      : phase === 'bypass'
        ? { status: 'BYPASS', cls: 'text-[#FFB000]', color: '#FFB000', fill: 0.58 }
        : phase === 'clear'
          ? { status: 'OWNED', cls: 'text-primary-green-light', color: '#78F654', fill: 1 }
          : { status: 'SCAN', cls: 'text-alert-yellow', color: '#eae747', fill: 0.42 };

  const passedRows = DIAGNOSTIC_ROWS.filter((row) => completed >= row.passAt).length;
  const passed = passedRows + (phase === 'clear' ? 1 : 0);
  const allPassed = passed >= DIAGNOSTIC_CHECK_COUNT;

  return (
    <BootPanelFrame
      title="SYS_DIAGNOSTICS"
      accent={accent}
      right={
        <span className="tabular-nums">
          POST // <span className={allPassed ? 'text-primary-green-light' : 'text-alert-yellow'}>{passed}/{DIAGNOSTIC_CHECK_COUNT} PASS</span>
        </span>
      }
      className="h-[262px]"
      bodyClassName="px-3.5 py-2.5 flex flex-col justify-between"
      delay={0.05}
    >
      {DIAGNOSTIC_ROWS.map((row) => {
        const isGpu = row.label === 'GPU_PIPELINE';
        const ok = completed >= row.passAt;
        return (
          <BarRow
            key={row.label}
            label={row.label}
            detail={isGpu ? (graphicsMode === 'POTATO' ? 'POTATO // 30FPS' : 'HIGH_VOLTAGE') : row.detail}
            fill={ok ? row.fill : PENDING_FILL}
            color={ok ? '#78F654' : '#eae747'}
            status={ok ? 'OK' : 'TEST'}
            statusClass={ok ? 'text-primary-green-light' : 'text-alert-yellow boot-blink'}
          />
        );
      })}
      <BarRow
        label="SENTINEL_FW"
        detail="ICE // TRACE"
        fill={firewall.fill}
        color={firewall.color}
        status={firewall.status}
        statusClass={firewall.cls}
      />
    </BootPanelFrame>
  );
};
