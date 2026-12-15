import { memo, useMemo } from 'react';
import { HUD_COLORS } from '@/ui/config/HudColors';

type CrackLevel = 0 | 1 | 2;

interface PanelCracksProps {
  /** 0 = intact, 1 = damaged (hairlines), 2 = critical (red fractures + glitch) */
  level: CrackLevel;
  /** Stable per-panel seed so every panel cracks differently but deterministically. */
  seed: number;
  /** Space reserved for the title bar (px) so fractures never cross the panel header text. */
  headerOffset?: number;
}

// Tiny deterministic PRNG (mulberry32)
const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Edge anchor points (viewBox 0..100), corners first so damaged panels crack at the rim. */
const ANCHORS: ReadonlyArray<readonly [number, number, number]> = [
  // x, y, inward angle (deg)
  [0, 100, -45],
  [100, 100, -135],
  [100, 4, 135],
  [0, 4, 45],
  [0, 55, 0],
  [100, 38, 180],
  [62, 100, -90],
  [28, 100, -80],
];

const buildCrack = (rand: () => number, ax: number, ay: number, angleDeg: number, length: number): string[] => {
  const paths: string[] = [];
  let x = ax;
  let y = ay;
  let a = (angleDeg * Math.PI) / 180;
  let d = `M${x.toFixed(1)} ${y.toFixed(1)}`;
  const segs = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < segs; i++) {
    a += (rand() - 0.5) * 1.1;
    const step = (length / segs) * (0.6 + rand() * 0.8);
    x += Math.cos(a) * step;
    y += Math.sin(a) * step;
    d += ` L${x.toFixed(1)} ${y.toFixed(1)}`;
    // Occasional branch
    if (i > 0 && rand() > 0.62) {
      const ba = a + (rand() > 0.5 ? 1 : -1) * (0.5 + rand() * 0.7);
      const bl = step * (0.6 + rand());
      paths.push(
        `M${x.toFixed(1)} ${y.toFixed(1)} L${(x + Math.cos(ba) * bl).toFixed(1)} ${(y + Math.sin(ba) * bl).toFixed(1)} L${(
          x +
          Math.cos(ba + 0.4) * bl * 1.6
        ).toFixed(1)} ${(y + Math.sin(ba + 0.4) * bl * 1.6).toFixed(1)}`
      );
    }
  }
  paths.unshift(d);
  return paths;
};

/**
 * Procedural border fractures for a hurt panel. Pure SVG (no assets), drawn above the (dimmed)
 * body content but below the title bar, with non-scaling strokes so they stay crisp at any size.
 */
export const PanelCracks = memo(({ level, seed, headerOffset = 41 }: PanelCracksProps) => {
  const { hairlines, fractures } = useMemo(() => {
    const rand = rng(seed * 2654435761);
    const hair: string[] = [];
    const frac: string[] = [];
    for (let i = 0; i < ANCHORS.length; i++) {
      const [ax, ay, ang] = ANCHORS[(i + seed) % ANCHORS.length];
      const jitter = (rand() - 0.5) * 10;
      const isHair = i < 2;
      const len = isHair ? 14 + rand() * 8 : 18 + rand() * 22;
      const paths = buildCrack(rand, Math.max(0, Math.min(100, ax + (ay === 100 || ay === 4 ? jitter : 0))), Math.max(4, Math.min(100, ay + (ax === 0 || ax === 100 ? jitter : 0))), ang, len);
      if (isHair) hair.push(...paths);
      else frac.push(...paths);
    }
    return { hairlines: hair, fractures: frac.slice(0, 9) };
  }, [seed]);

  if (level === 0) return null;
  const critical = level === 2;

  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 pointer-events-none z-[46] overflow-hidden"
      style={{ top: headerOffset }}
      data-crack-level={level}
    >
      <svg
        className={critical ? 'absolute inset-0 w-full h-full meso-crack-flicker' : 'absolute inset-0 w-full h-full'}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {critical && (
          <g stroke={HUD_COLORS.CRITICAL} strokeOpacity={0.45} strokeWidth={5} fill="none" strokeLinecap="round" strokeLinejoin="round">
            {hairlines.concat(fractures).map((d, i) => (
              <path key={`g${i}`} d={d} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        )}
        <g
          stroke={critical ? '#FFE3DE' : 'rgba(255,248,220,0.55)'}
          strokeWidth={critical ? 1.6 : 1.1}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {(critical ? hairlines.concat(fractures) : hairlines).map((d, i) => (
            <path key={`c${i}`} d={d} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      </svg>
      {critical && (
        <>
          {/* Glitch slices that jump around the failing panel */}
          <div
            className="absolute inset-x-0 h-[7px] meso-panel-glitch-slice"
            style={{
              background: `linear-gradient(90deg, transparent 0%, ${HUD_COLORS.CRITICAL}66 18%, rgba(255,255,255,0.35) 46%, ${HUD_COLORS.CRITICAL}55 70%, transparent 100%)`,
              mixBlendMode: 'screen',
            }}
          />
          <div
            className="absolute inset-x-0 h-[3px] meso-panel-glitch-slice-b"
            style={{ background: `linear-gradient(90deg, transparent, ${HUD_COLORS.CRITICAL}88 30%, transparent 75%)` }}
          />
        </>
      )}
    </div>
  );
});

PanelCracks.displayName = 'PanelCracks';
