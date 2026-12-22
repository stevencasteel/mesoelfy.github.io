import { useEffect, useRef } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { GameStream } from '@/engine/state/GameStream';
import { hpBand, HpBand } from '@/ui/kit/atoms/vitalsBands';

/** The core crystal: an octahedron, drawn with a 2D context so it does not cost a whole WebGL canvas. */
const VERTS = [[1, 0, 0], [-1, 0, 0], [0, 1.25, 0], [0, -1.25, 0], [0, 0, 1], [0, 0, -1]] as const;
const FACES = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]] as const;
const LIGHT = [0.4, 0.75, 0.53] as const;
const FRAME_MS = 1000 / 30;

interface Look {
  rgb: [number, number, number];
  spin: number;
  wobble: number;
  fill: number;
}
const BAND_LOOK: Record<HpBand, Look> = {
  STABLE: { rgb: [0, 240, 255], spin: 0.7, wobble: 0.05, fill: 0.28 },
  DAMAGED: { rgb: [234, 231, 71], spin: 1.6, wobble: 0.14, fill: 0.3 },
  CRITICAL: { rgb: [255, 0, 60], spin: 3.2, wobble: 0.3, fill: 0.35 },
};
const MENDING: Look = { rgb: [200, 107, 255], spin: 6, wobble: 0.18, fill: 0.8 };
const DOWN: Look = { rgb: [255, 0, 60], spin: 0.5, wobble: 0.35, fill: 0.12 };

const currentLook = (): Look => {
  const hp = GameStream.get('PLAYER_HEALTH');
  const max = GameStream.get('PLAYER_MAX_HEALTH');
  if (GameStream.get('PLAYER_INTERACTION_STATE') > 0) return MENDING;
  if (max > 0 && hp <= 0) return DOWN;
  return BAND_LOOK[hpBand(max > 0 ? hp / max : 1)];
};

export const MiniCrystal = () => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const rgb = [0, 240, 255];
    const pts = VERTS.map(() => [0, 0, 0]);
    let spin = 0.7;
    let wobble = 0.05;
    let fill = 0.28;
    let angle = 0;
    let last = 0;
    let raf = 0;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < FRAME_MS - 2) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      const size = canvas.width;
      if (size < 8) return;

      const look = currentLook();
      const k = Math.min(1, dt * 6);
      for (let i = 0; i < 3; i++) rgb[i] += (look.rgb[i] - rgb[i]) * k;
      spin += (look.spin - spin) * k;
      wobble += (look.wobble - wobble) * k;
      fill += (look.fill - fill) * k;
      if (!useStore.getState().isSimulationPaused) angle += spin * dt;

      const t = now / 1000;
      const cy = Math.cos(angle), sy = Math.sin(angle);
      const tilt = 0.35 + Math.sin(t * 0.8) * 0.12;
      const cx = Math.cos(tilt), sx = Math.sin(tilt);
      VERTS.forEach(([x0, y0, z0], i) => {
        const s = 1 + Math.sin(t * 5 + i * 2.1) * wobble;
        const x = (x0 * cy + z0 * sy) * s;
        const z = (-x0 * sy + z0 * cy) * s;
        const y = y0 * s;
        pts[i][0] = x;
        pts[i][1] = y * cx - z * sx;
        pts[i][2] = y * sx + z * cx;
      });

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const c = size / 2;
      const r = size * 0.3;
      const col = `${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0}`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1, size / 90);
      // Far faces first, as faint edges; near faces shaded on top
      for (const front of [false, true]) {
        for (const [ia, ib, ic] of FACES) {
          const a = pts[ia], b = pts[ib], d = pts[ic];
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
          let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const out = nx * (a[0] + b[0] + d[0]) + ny * (a[1] + b[1] + d[1]) + nz * (a[2] + b[2] + d[2]) < 0 ? -1 : 1;
          const len = (Math.hypot(nx, ny, nz) || 1) * out;
          nx /= len; ny /= len; nz /= len;
          if (nz > 0 !== front) continue;
          ctx.beginPath();
          ctx.moveTo(c + a[0] * r, c - a[1] * r);
          ctx.lineTo(c + b[0] * r, c - b[1] * r);
          ctx.lineTo(c + d[0] * r, c - d[1] * r);
          ctx.closePath();
          if (front) {
            const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
            ctx.fillStyle = `rgba(${col},${(fill * (0.25 + lit)).toFixed(3)})`;
            ctx.fill();
          }
          ctx.strokeStyle = `rgba(${col},${front ? 1 : 0.3})`;
          ctx.stroke();
        }
      }
    };
    // Measured only when it changes: reading the size every frame would force a layout every frame
    const observer = new ResizeObserver(([entry]) => {
      canvas.width = canvas.height = Math.round(entry.contentRect.width * Math.min(2, window.devicePixelRatio || 1));
    });
    observer.observe(canvas);
    raf = requestAnimationFrame(draw);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="block w-full h-full" />;
};
