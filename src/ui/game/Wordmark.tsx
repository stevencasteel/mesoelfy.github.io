import { useEffect, useRef } from 'react';
import { ASCII_TITLE } from '@/engine/config/TextAssets';

const ROWS = ASCII_TITLE.replace(/^\n/, '').replace(/\n$/, '').split('\n');
const COLS = Math.max(...ROWS.map((r) => r.length));
/** Dots per character cell. The shades are drawn as dot patterns, so no font has to have them. */
const DOT_X = 6;
const DOT_Y = 10;
const FRAME_MS = 1000 / 24;

const inked = (ch: string, x: number, y: number): boolean => {
  switch (ch) {
    case '█': return true;
    case '▓': return (x + y) % 2 === 0 || y % 2 === 0;
    case '▒': return (x + y) % 2 === 0;
    case '░': return x % 2 === 0 && y % 2 === 0;
    case '▄': return y >= DOT_Y / 2;
    case '▀': return y < DOT_Y / 2;
    case '▐': return x >= DOT_X / 2;
    case '▌': return x < DOT_X / 2;
    default: return false;
  }
};

/** The letters as a white stencil; colour is painted per cell and then cut out with this. */
const createStencil = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = COLS * DOT_X;
  c.height = ROWS.length * DOT_Y;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fff';
    ROWS.forEach((row, r) => {
      Array.from(row).forEach((ch, q) => {
        for (let y = 0; y < DOT_Y; y++) for (let x = 0; x < DOT_X; x++) if (inked(ch, x, y)) ctx.fillRect(q * DOT_X + x, r * DOT_Y + y, 1, 1);
      });
    });
  }
  return c;
};

/** Lighter shades glow less, so the solid strokes carry the letter shapes. */
const WEIGHT: Record<string, number> = { '▓': 0.72, '▒': 0.5, '░': 0.42 };
const GREEN = [120, 246, 84];
const RED = [255, 20, 66];
const PURPLE = [200, 107, 255];

/** MESOELFY in block characters: every cell breathes on its own clock and catches the boot log's colours. */
export const Wordmark = ({ mix }: { mix: { red: number; purple: number } }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const mixRef = useRef(mix);
  useEffect(() => {
    mixRef.current = mix;
  }, [mix]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const stencil = createStencil();
    canvas.width = stencil.width;
    canvas.height = stencil.height;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cells = COLS * ROWS.length;
    const weight = Float32Array.from({ length: cells }, (_, i) => WEIGHT[ROWS[Math.floor(i / COLS)][i % COLS]] ?? 1);
    const phase = Float32Array.from({ length: cells }, () => Math.random());
    const pick = Float32Array.from({ length: cells }, () => Math.random());
    let red = 0;
    let purple = 0;
    let last = 0;
    let born = 0;
    let raf = 0;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < FRAME_MS - 2) return;
      if (!born) born = now;
      last = now;
      const t = now / 1000;
      const age = still ? 9 : (now - born) / 1000;
      red += (mixRef.current.red - red) * 0.3;
      purple += (mixRef.current.purple - purple) * 0.3;
      const sweep = ((t * 0.55) % 1.6) * (COLS + 20) - 10;

      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let r = 0; r < ROWS.length; r++) {
        // A corrupted signal tears whole rows sideways
        const tear = red > 0.4 && Math.random() < 0.25 ? Math.round((Math.random() - 0.5) * 8) : 0;
        for (let q = 0; q < COLS; q++) {
          const i = r * COLS + q;
          if (age * 1.6 < pick[i] + q / COLS) continue;
          const hue = pick[i] < red ? RED : pick[i] < red + purple ? PURPLE : GREEN;
          const breath = still ? 0.9 : 0.62 + 0.38 * Math.sin((t * (0.7 + phase[i]) + phase[i]) * Math.PI * 2);
          // Letters are solid at the top and dissolve into drips below
          const body = r < 5 ? (0.76 + 0.24 * breath) * weight[i] : (0.8 - (r - 5) * 0.12) * (0.4 + 0.6 * breath);
          const glint = Math.max(0, 1 - Math.abs(q + r - sweep) / 4) * 0.7;
          const w = (c: number) => Math.round(c * body + (255 - c * body) * glint);
          ctx.fillStyle = `rgb(${w(hue[0])},${w(hue[1])},${w(hue[2])})`;
          ctx.fillRect(q * DOT_X + tear, r * DOT_Y, DOT_X, DOT_Y);
        }
      }
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(stencil, 0, 0);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <h1 className="wordmark" aria-label="Mesoelfy">
      <canvas ref={ref} style={{ aspectRatio: `${COLS * DOT_X} / ${ROWS.length * DOT_Y}` }} />
    </h1>
  );
};
