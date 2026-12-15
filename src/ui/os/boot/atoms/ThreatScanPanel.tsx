import { clsx } from 'clsx';
import { THREAT_NODES, threatPhaseForStep, ThreatPhase } from '../data/bootContent';
import { BootPanelFrame } from './BootPanelFrame';

const PHASE_STYLE: Record<ThreatPhase, { label: string; text: string; dot: string; hex: string }> = {
  scan: { label: 'SCANNING', text: 'text-alert-yellow', dot: 'bg-alert-yellow', hex: '#eae747' },
  hostile: { label: 'HOSTILE', text: 'text-[#FF3B30]', dot: 'bg-[#FF3B30]', hex: '#FF3B30' },
  bypass: { label: 'SPOOFED', text: 'text-[#FFB000]', dot: 'bg-[#FFB000]', hex: '#FFB000' },
  clear: { label: 'NEUTRALIZED', text: 'text-primary-green-light', dot: 'bg-primary-green-light', hex: '#78F654' },
};

const TRACE_BY_PHASE: Record<ThreatPhase, number> = { scan: 0.34, hostile: 0.88, bypass: 0.52, clear: 0.06 };

export const ThreatScanPanel = ({ step, completed, accent }: { step: number; completed: number; accent: string }) => {
  const phase = threatPhaseForStep(step, completed);
  const style = PHASE_STYLE[phase];
  const trace = TRACE_BY_PHASE[phase];
  const total = THREAT_NODES.length;

  return (
    <BootPanelFrame
      title="THREAT_SCAN"
      accent={accent}
      right={
        <span className={style.text}>
          {phase === 'clear' ? `0 ACTIVE // ${total}/${total} CLEARED` : `${total} CONTACTS`}
        </span>
      }
      className="h-[262px]"
      bodyClassName="flex gap-4 px-3.5 py-3"
      delay={0.12}
    >
      {/* Radar */}
      <div className="relative w-[132px] h-[132px] shrink-0 self-center rounded-full border overflow-hidden" style={{ borderColor: `${style.hex}66`, background: 'radial-gradient(circle, rgba(10,30,14,0.95) 0%, rgba(2,8,4,0.95) 70%)', transition: 'border-color 0.4s ease' }}>
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-full animate-spin"
          style={{ animationDuration: '2.6s', background: `conic-gradient(from 0deg, ${style.hex}88 0deg, ${style.hex}22 40deg, transparent 90deg)` }}
        />
        <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full" aria-hidden="true">
          <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(120,246,84,0.30)" strokeWidth="0.8" />
          <circle cx="50" cy="50" r="31" fill="none" stroke="rgba(120,246,84,0.25)" strokeWidth="0.7" strokeDasharray="2 2" />
          <circle cx="50" cy="50" r="16" fill="none" stroke="rgba(120,246,84,0.25)" strokeWidth="0.7" />
          <line x1="50" y1="3" x2="50" y2="97" stroke="rgba(120,246,84,0.22)" strokeWidth="0.6" />
          <line x1="3" y1="50" x2="97" y2="50" stroke="rgba(120,246,84,0.22)" strokeWidth="0.6" />
          <circle cx="50" cy="50" r="2.4" fill="#E8FFFF" />
        </svg>
        {THREAT_NODES.map((n, i) => (
          <span key={n.id} className="absolute w-0 h-0" style={{ left: `${n.x}%`, top: `${n.y}%` }}>
            <span className={clsx('absolute -left-[4px] -top-[4px] w-2 h-2 rotate-45', style.dot)} style={{ boxShadow: `0 0 8px ${style.hex}` }} />
            {phase !== 'clear' && (
              <span className="boot-ping absolute -left-[8px] -top-[8px] w-4 h-4 rounded-full border" style={{ borderColor: style.hex, animationDelay: `${i * 0.35}s` }} />
            )}
          </span>
        ))}
      </div>

      {/* Contact list */}
      <div className="flex-1 min-w-0 flex flex-col justify-between font-tech">
        <ul className="flex flex-col gap-[7px]">
          {THREAT_NODES.map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-2 leading-none">
              <span className="flex items-center gap-2 min-w-0">
                <span className={clsx('w-1.5 h-1.5 shrink-0 rotate-45', style.dot)} />
                <span className="text-[12px] font-bold tracking-[0.06em] text-gray-100 truncate">{n.id}</span>
              </span>
              <span className={clsx('text-[11px] font-bold tracking-[0.08em]', style.text, phase === 'hostile' && 'boot-blink')}>{style.label}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-[11px] tracking-[0.12em] text-gray-300">
            <span>TRACE_RISK</span>
            <span className={style.text}>{Math.round(trace * 100)}%</span>
          </div>
          <div className="h-2 bg-white/[0.07] overflow-hidden">
            <div className="h-full origin-left" style={{ background: style.hex, transform: `scaleX(${trace})`, boxShadow: `0 0 10px ${style.hex}`, transition: 'transform 0.5s cubic-bezier(0.2,0.8,0.2,1), background-color 0.3s ease' }} />
          </div>
        </div>
      </div>
    </BootPanelFrame>
  );
};
