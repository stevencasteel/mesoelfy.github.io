import { memo } from 'react';

/**
 * Full-bleed backdrop layers for the boot screen: synthwave perspective floor (echoes the
 * in-game arena grid), horizon glow, CRT scanlines, vignette and a slow scan bar.
 * Everything is CSS (composited transforms only) — no canvas, no per-frame JS.
 */
export const BootBackdrop = memo(({ accent }: { accent: string }) => (
  <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
    {/* Horizon glow */}
    <div
      className="absolute left-0 right-0"
      style={{
        top: '52%',
        height: '22%',
        background: `radial-gradient(ellipse 60% 100% at 50% 0%, ${accent}38 0%, rgba(158,78,165,0.16) 38%, transparent 72%)`,
        transition: 'background 0.5s ease',
      }}
    />
    <div className="absolute left-0 right-0 h-px" style={{ top: '52%', background: `linear-gradient(90deg, transparent, ${accent}AA 30%, #BC86BA 50%, ${accent}AA 70%, transparent)`, boxShadow: `0 0 18px ${accent}`, transition: 'background 0.5s ease' }} />

    {/* Perspective floor */}
    <div className="absolute left-0 right-0 bottom-0 overflow-hidden" style={{ top: '52%', perspective: '420px', perspectiveOrigin: '50% 0%' }}>
      <div
        className="absolute"
        style={{
          left: '-60%',
          right: '-60%',
          top: 0,
          height: '260%',
          transformOrigin: '50% 0%',
          transform: 'rotateX(68deg)',
        }}
      >
        <div
          className="boot-grid-scroll absolute inset-x-0"
          style={{
            top: '-64px',
            bottom: 0,
            backgroundImage: `linear-gradient(${accent}AA 2px, transparent 2px), linear-gradient(90deg, rgba(188,134,186,0.75) 2px, transparent 2px)`,
            backgroundSize: '64px 64px, 64px 64px',
            transition: 'background-image 0.5s ease',
          }}
        />
      </div>
      {/* Fade the floor into the horizon */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.5) 25%, rgba(0,0,0,0.05) 65%, rgba(0,0,0,0.2) 100%)' }} />
    </div>

    {/* CRT scanlines + vignette */}
    <div className="absolute inset-0" style={{ backgroundImage: 'repeating-linear-gradient(0deg, rgba(0,0,0,0.28) 0px, rgba(0,0,0,0.28) 1px, transparent 1px, transparent 3px)' }} />
    <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse 75% 70% at 50% 45%, transparent 55%, rgba(0,0,0,0.85) 100%)' }} />
    <div className="boot-scanline absolute left-0 right-0 top-0 h-[12vh]" style={{ background: `linear-gradient(to bottom, transparent, ${accent}0F 60%, ${accent}26 100%)` }} />
  </div>
));

BootBackdrop.displayName = 'BootBackdrop';
