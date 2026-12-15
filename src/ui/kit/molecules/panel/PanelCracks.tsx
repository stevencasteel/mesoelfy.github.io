import { memo, useMemo } from 'react';

type CrackLevel = 0 | 1 | 2;

/** Neutral glass white (never red: red jagged lines read as lightning / tethers). */
const HAIRLINE = '#EAF2F4';

interface PanelCracksProps {
  /** 0 = intact, 1 = damaged (a couple of hairlines), 2 = critical (a few more faint hairlines) */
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
 * Procedural glass hairlines for a hurt panel. Pure SVG (no assets), drawn above the body content
 * but below the title bar, with non-scaling strokes so they stay crisp at any size.
 *
 * Round 4 grammar: cracks are SUBTLE WHITE hairlines only. Red jagged fractures read as
 * lightning / tethers in the arena, so "critical" is carried by the red border pulse + header
 * chip instead; level 2 only adds a few more (still faint, still white) hairlines.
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
      const len = isHair ? 12 + rand() * 7 : 10 + rand() * 12;
      const paths = buildCrack(rand, Math.max(0, Math.min(100, ax + (ay === 100 || ay === 4 ? jitter : 0))), Math.max(4, Math.min(100, ay + (ax === 0 || ax === 100 ? jitter : 0))), ang, len);
      if (isHair) hair.push(...paths);
      else frac.push(...paths);
    }
    return { hairlines: hair, fractures: frac.slice(0, 4) };
  }, [seed]);

  if (level === 0) return null;
  const critical = level === 2;
  const paths = critical ? hairlines.concat(fractures) : hairlines;

  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 pointer-events-none z-[46] overflow-hidden"
      style={{ top: headerOffset }}
      data-crack-level={level}
    >
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <g
          stroke={HAIRLINE}
          strokeOpacity={critical ? 0.42 : 0.3}
          strokeWidth={critical ? 1.1 : 0.9}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {paths.map((d, i) => (
            <path key={`c${i}`} d={d} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      </svg>
    </div>
  );
});

PanelCracks.displayName = 'PanelCracks';
