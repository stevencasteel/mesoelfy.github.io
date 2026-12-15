import { RefObject, useEffect } from 'react';

/** Every panel title bar / status-chip strip carries this attribute (see IntelligentHeader). */
export const PANEL_HEADER_ATTR = 'data-panel-header';

/** Entities crossing a panel header are drawn at this opacity so the title + chips stay legible. */
export const HEADER_OCCLUSION_ALPHA = 0.4;

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

const round1 = (v: number) => Math.round(v * 10) / 10;

const applyMask = (el: HTMLElement, mask: string) => {
  const s = el.style as CSSStyleDeclaration & { webkitMaskImage?: string; webkitMaskSize?: string; webkitMaskRepeat?: string };
  s.maskImage = mask;
  s.webkitMaskImage = mask;
  const size = mask ? '100% 100%' : '';
  const repeat = mask ? 'no-repeat' : '';
  s.maskSize = size;
  s.webkitMaskSize = size;
  s.maskRepeat = repeat;
  s.webkitMaskRepeat = repeat;
};

/**
 * HEADERS ABOVE GAMEPLAY.
 *
 * The game-overlay canvas (entities, beams, bullets) is layered above the panels so the fight
 * reads over the dashboard, which used to bury panel title bars and status chips under enemies
 * and beams. This puts a static CSS mask on the overlay wrapper: fully opaque everywhere, except
 * over each panel header strip where the overlay is drawn at ~40% -- entities crossing a header
 * fade so the title, state tag and chips stay crisp, and the rest of the arena is untouched.
 *
 * The mask is rebuilt only on layout changes (resize, ResizeObserver on the dashboard, dashboard
 * scale changes, entrance settle, scroll), never per frame, and written straight to the DOM.
 */
export function useHeaderOcclusionMask(
  targetRef: RefObject<HTMLElement | null>,
  observeRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  /** Anything that moves the panels without resizing them (dashboard scale, remounts). */
  layoutKey: string | number
) {
  useEffect(() => {
    const target = targetRef.current;
    if (!target || typeof window === 'undefined') return;

    if (!enabled) {
      applyMask(target, '');
      return;
    }

    let lastMask = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settleTimers: ReturnType<typeof setTimeout>[] = [];

    const compute = () => {
      timer = null;
      const tr = target.getBoundingClientRect();
      const w = target.offsetWidth;
      const h = target.offsetHeight;
      if (w <= 0 || h <= 0 || tr.width <= 0 || tr.height <= 0) return;
      const kx = w / tr.width;
      const ky = h / tr.height;

      const nodes = document.querySelectorAll<HTMLElement>(`[${PANEL_HEADER_ATTR}]`);
      let holes = '';
      let fades = '';
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.getClientRects().length === 0) continue;
        const r = node.getBoundingClientRect();
        const x0 = Math.max(0, (r.left - tr.left) * kx);
        const y0 = Math.max(0, (r.top - tr.top) * ky);
        const x1 = Math.min(w, (r.right - tr.left) * kx);
        const y1 = Math.min(h, (r.bottom - tr.top) * ky);
        if (x1 - x0 < 2 || y1 - y0 < 2) continue;
        const x = round1(x0);
        const y = round1(y0);
        const rw = round1(x1 - x0);
        const rh = round1(y1 - y0);
        // Hole in the opaque sheet (panel headers never overlap each other) ...
        holes += `M${x} ${y}h${rw}v${rh}h${-rw}z`;
        // ... refilled at the occlusion alpha
        fades += `<rect x='${x}' y='${y}' width='${rw}' height='${rh}'/>`;
      }

      let mask = '';
      if (holes) {
        const svg =
          `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>` +
          `<path fill='#fff' fill-rule='evenodd' d='M0 0h${w}v${h}h${-w}z${holes}'/>` +
          `<g fill='#fff' fill-opacity='${HEADER_OCCLUSION_ALPHA}'>${fades}</g>` +
          `</svg>`;
        mask = svgUrl(svg);
      }
      if (mask !== lastMask) {
        lastMask = mask;
        applyMask(target, mask);
      }
    };

    const schedule = (delay = 60) => {
      if (timer !== null) return;
      timer = setTimeout(compute, delay);
    };
    const onLayout = () => schedule();

    compute();
    // Entrance animations (panels rise 20px over ~0.5s, staggered) and the dashboard scale
    // transition (300ms) settle after mount: re-measure once they are done.
    for (const ms of [380, 900, 1700]) settleTimers.push(setTimeout(compute, ms));

    window.addEventListener('resize', onLayout);
    document.addEventListener('scroll', onLayout, true);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onLayout);
      if (observeRef.current) ro.observe(observeRef.current);
      ro.observe(target);
    }

    return () => {
      if (timer !== null) clearTimeout(timer);
      settleTimers.forEach(clearTimeout);
      window.removeEventListener('resize', onLayout);
      document.removeEventListener('scroll', onLayout, true);
      ro?.disconnect();
    };
  }, [targetRef, observeRef, enabled, layoutKey]);

  // Drop the mask when the host unmounts
  useEffect(() => {
    const target = targetRef.current;
    return () => {
      if (target) applyMask(target, '');
    };
  }, [targetRef]);
}
