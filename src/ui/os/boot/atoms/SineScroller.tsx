import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';

interface SineScrollerProps {
  text: string;
  width: number;
  height: number;
  /** Pixels per second. */
  speed?: number;
}

const GRADIENT_STEPS = 48;

const lerp = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

/** green (#78F654) → white-cyan → purple (#BC86BA) → green, sampled across the strip width. */
const buildPalette = (): string[] => {
  const stops: [number, number, number][] = [
    [120, 246, 84],
    [226, 255, 214],
    [188, 134, 186],
    [158, 78, 165],
    [120, 246, 84],
  ];
  const out: string[] = [];
  for (let i = 0; i < GRADIENT_STEPS; i++) {
    const f = (i / (GRADIENT_STEPS - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(f));
    const t = f - k;
    const a = stops[k];
    const b = stops[k + 1];
    out.push(`rgb(${lerp(a[0], b[0], t)},${lerp(a[1], b[1], t)},${lerp(a[2], b[2], t)})`);
  }
  return out;
};

const resolveFontFamily = (): string => {
  if (typeof window === 'undefined') return 'sans-serif';
  const v = getComputedStyle(document.documentElement).getPropertyValue('--font-montserrat').trim();
  return v ? `${v}, Impact, sans-serif` : 'Impact, "Arial Black", sans-serif';
};

/** Classic demoscene / keygen sine scroller on a 2D canvas. Allocation-free per frame. */
export const SineScroller = ({ text, width, height, speed = 150 }: SineScrollerProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const glyphs = Array.from(text);
    const offsets = new Float32Array(glyphs.length);
    const palette = buildPalette();
    const fontPx = Math.round(height * 0.42);
    const amp = height * 0.2;
    const baseY = height * 0.56;
    let totalW = 1;
    let fontSpec = '';

    const measure = () => {
      fontSpec = `900 ${fontPx}px ${resolveFontFamily()}`;
      ctx.font = fontSpec;
      let x = 0;
      for (let i = 0; i < glyphs.length; i++) {
        offsets[i] = x;
        x += ctx.measureText(glyphs[i]).width + fontPx * 0.06;
      }
      totalW = Math.max(1, x);
    };
    measure();

    let raf = 0;
    let lastDraw = -1;
    let cancelled = false;

    const draw = (tSec: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.font = fontSpec;
      ctx.textBaseline = 'middle';
      const scroll = (tSec * speed) % totalW;
      for (let i = 0; i < glyphs.length; i++) {
        let x = offsets[i] - scroll + width * 0.15;
        if (x < -fontPx) x += totalW;
        if (x > width + fontPx) continue;
        const g = glyphs[i];
        if (g === ' ') continue;
        const y = baseY + Math.sin(x * 0.0105 + tSec * 2.6) * amp;
        const ci = Math.max(0, Math.min(GRADIENT_STEPS - 1, Math.floor((x / width) * GRADIENT_STEPS)));
        // Drop "shadow" pass (cheap fake glow; no shadowBlur in software raster)
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#350E3A';
        ctx.fillText(g, x + 3, y + 3);
        ctx.globalAlpha = 1;
        ctx.fillStyle = palette[ci];
        ctx.fillText(g, x, y);
      }
    };

    if (reducedMotion) {
      draw(0);
    } else {
      const start = performance.now();
      const loop = (now: number) => {
        if (cancelled) return;
        // ~40fps cap keeps it cheap under software rendering.
        if (lastDraw < 0 || now - lastDraw >= 24) {
          lastDraw = now;
          draw((now - start) / 1000);
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    // Re-measure once webfonts are ready so glyph spacing matches the final face.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (cancelled) return;
        measure();
        if (reducedMotion) draw(0);
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [text, width, height, speed, reducedMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" style={{ width, height }} className="block pointer-events-none" />;
};
