import { memo } from 'react';

interface BootTickerProps {
  text: string;
  accent: string;
}

/**
 * Footer news ticker: a single straight, low-contrast line that scrolls linearly (two copies
 * translate by -50% for a seamless loop). Sits in the footer chrome, well clear of the INITIALIZE
 * call-to-action; static under reduced motion. Pure CSS, composited transform only.
 */
export const BootTicker = memo(({ text, accent }: BootTickerProps) => (
  <div
    aria-hidden="true"
    className="relative h-full overflow-hidden select-none pointer-events-none"
    style={{
      maskImage: 'linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)',
      WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)',
    }}
  >
    <div className="boot-ticker absolute inset-y-0 left-0 flex items-center whitespace-nowrap font-tech text-[11px] tracking-[0.32em] text-gray-500 will-change-transform">
      {[0, 1].map((copy) => (
        <span key={copy} className="flex items-center pr-[0.32em]">
          {text}
          <span className="mx-6" style={{ color: `${accent}99` }}>◆</span>
        </span>
      ))}
    </div>
  </div>
));

BootTicker.displayName = 'BootTicker';
