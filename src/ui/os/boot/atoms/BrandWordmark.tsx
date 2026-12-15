import { CSSProperties, memo } from 'react';

/** Same brand asset the dashboard header uses (HeaderLogo): logo mark + heavy lowercase "mesoelfy". */
const LOGO_COMBINATION = '/assets/ui/logo_combination.svg';
/** viewBox 49991 x 11452 */
const LOGO_ASPECT = 49991 / 11452;

const LOGO_MASK: CSSProperties = {
  maskImage: `url('${LOGO_COMBINATION}')`,
  WebkitMaskImage: `url('${LOGO_COMBINATION}')`,
  maskSize: '100% 100%',
  WebkitMaskSize: '100% 100%',
  maskRepeat: 'no-repeat',
  WebkitMaskRepeat: 'no-repeat',
  maskPosition: 'center',
  WebkitMaskPosition: 'center',
};

/** LED/CRT row texture laid over the fill: the "ASCII terminal" treatment, kept on-brand. */
const SCANLINES = 'repeating-linear-gradient(180deg, transparent 0 3px, rgba(0,0,0,0.34) 3px 4px)';

interface BrandWordmarkProps {
  /** Rendered height of the logotype in px (width follows the asset's aspect ratio). */
  height: number;
  /** Narrative accent (border/glow colour of the current boot phase). */
  accent: string;
  /** Colour of the chromatic glitch slice (defaults to a pale phosphor green). */
  glitchColor?: string;
}

/**
 * Boot-screen hero: the brand combination mark (identical asset to the dashboard header) rendered
 * as a phosphor-green CRT sign — vertical gradient fill, scanline rows, a sweeping sheen and
 * periodic chromatic glitch slices. Pure CSS; no per-frame JS.
 */
export const BrandWordmark = memo(({ height, accent, glitchColor = '#D9FFC8' }: BrandWordmarkProps) => {
  const width = Math.round(height * LOGO_ASPECT);
  const fill = `${SCANLINES}, linear-gradient(180deg, #F4FFEC 0%, #C2FE9A 26%, #78F654 58%, #2FA81E 100%)`;

  return (
    <div className="relative shrink-0 select-none" style={{ width, height }} role="img" aria-label="mesoelfy">
      {/* Main sign: glow is a drop-shadow on the wrapper so it follows the masked letterforms */}
      <div
        aria-hidden="true"
        className="absolute left-0 top-0"
        style={{ width, height, filter: `drop-shadow(0 0 14px ${accent}66) drop-shadow(0 0 3px ${accent}AA)`, transition: 'filter 0.4s ease' }}
      >
        <div className="absolute inset-0" style={{ ...LOGO_MASK, backgroundImage: fill }} />
        <div className="absolute inset-0 overflow-hidden" style={LOGO_MASK}>
          <div className="boot-sheen absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/45 to-transparent" />
        </div>
      </div>

      {/* Chromatic glitch slices (clip-path keyframes; idle most of the cycle) */}
      <div
        aria-hidden="true"
        className="boot-glitch absolute left-0 top-0 pointer-events-none mix-blend-screen"
        style={{ width, height, ...LOGO_MASK, backgroundColor: glitchColor, opacity: 0.75 }}
      />
      <div
        aria-hidden="true"
        className="boot-glitch-alt absolute left-0 top-0 pointer-events-none mix-blend-screen"
        style={{ width, height, ...LOGO_MASK, backgroundColor: accent, opacity: 0.6 }}
      />
    </div>
  );
});

BrandWordmark.displayName = 'BrandWordmark';
