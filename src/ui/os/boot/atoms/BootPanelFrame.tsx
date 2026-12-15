import { ReactNode } from 'react';
import { clsx } from 'clsx';

interface BootPanelFrameProps {
  title: string;
  /** Accent hex for border/brackets/title. */
  accent: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Stagger the panel's entrance (seconds). */
  delay?: number;
}

/** Shared chrome for the boot-screen side panels: hairline frame, corner brackets, header strip. */
export const BootPanelFrame = ({ title, accent, right, children, className, bodyClassName, delay = 0 }: BootPanelFrameProps) => (
  <section
    className={clsx('boot-rise-in relative flex flex-col bg-black/80 overflow-hidden', className)}
    style={{
      animationDelay: `${delay}s`,
      border: `1px solid ${accent}55`,
      boxShadow: `0 0 24px ${accent}14, inset 0 0 30px rgba(0,0,0,0.6)`,
      transition: 'border-color 0.4s ease, box-shadow 0.4s ease',
    }}
  >
    {/* Corner brackets */}
    <span aria-hidden="true" className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 pointer-events-none" style={{ borderColor: accent, transition: 'border-color 0.4s ease' }} />
    <span aria-hidden="true" className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 pointer-events-none" style={{ borderColor: accent, transition: 'border-color 0.4s ease' }} />
    <span aria-hidden="true" className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 pointer-events-none" style={{ borderColor: accent, transition: 'border-color 0.4s ease' }} />
    <span aria-hidden="true" className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 pointer-events-none" style={{ borderColor: accent, transition: 'border-color 0.4s ease' }} />

    <header
      className="flex shrink-0 items-center justify-between px-3.5 h-8 border-b select-none"
      style={{ borderColor: `${accent}40`, background: `linear-gradient(90deg, ${accent}22, transparent 70%)`, transition: 'border-color 0.4s ease' }}
    >
      <span className="font-tech font-bold text-[12px] tracking-[0.22em] uppercase" style={{ color: accent, transition: 'color 0.4s ease' }}>
        {title}
      </span>
      {right && <span className="font-tech text-[11px] tracking-[0.12em] uppercase text-gray-300">{right}</span>}
    </header>

    <div className={clsx('relative flex-1 min-h-0', bodyClassName)}>{children}</div>
  </section>
);
