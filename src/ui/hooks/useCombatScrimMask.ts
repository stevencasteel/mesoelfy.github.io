import { RefObject, useEffect } from 'react';

/** Panel-body descendants carrying this attribute stay fully lit through the combat scrim. */
export const COMBAT_EXEMPT_ATTR = 'data-combat-exempt';

/** Breathing room (px) around each exempt readout. */
const HOLE_PAD = 3;

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
const round1 = (v: number) => Math.round(v * 10) / 10;

const applyMask = (el: HTMLElement, mask: string) => {
  const s = el.style as CSSStyleDeclaration & { webkitMaskImage?: string };
  s.maskImage = mask;
  s.webkitMaskImage = mask;
};

const hasElementNodes = (list: NodeList): boolean => {
  for (let i = 0; i < list.length; i++) if (list[i].nodeType === 1) return true;
  return false;
};

/**
 * COMBAT SCRIM EXEMPTIONS.
 *
 * During live combat each panel body is covered by a dark scrim (see globals.css) so entities
 * separate from portraits and dense text. Elements marked `data-combat-exempt` (pilot HP,
 * available points, upgrade rows) must stay fully readable: this cuts a hole in the scrim (an
 * SVG mask) over each of them. Holes don't depend on the content's stacking contexts, so any
 * marked element is lit regardless of how deep it sits in the panel tree.
 *
 * Recomputed only on layout changes (body resize, element add/remove, exempt attribute changes,
 * inner scroll) plus one settle pass for entrance animations -- never per frame.
 */
export function useCombatScrimMask(bodyRef: RefObject<HTMLElement | null>, scrimRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const body = bodyRef.current;
    const scrim = scrimRef.current;
    if (!body || !scrim || typeof window === 'undefined') return;

    let lastMask = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settle: ReturnType<typeof setTimeout> | null = null;

    const compute = () => {
      timer = null;
      const nodes = body.querySelectorAll<HTMLElement>(`[${COMBAT_EXEMPT_ATTR}]`);
      let mask = '';
      if (nodes.length > 0) {
        const sr = scrim.getBoundingClientRect();
        const w = scrim.offsetWidth;
        const h = scrim.offsetHeight;
        if (w > 0 && h > 0 && sr.width > 0 && sr.height > 0) {
          const kx = w / sr.width;
          const ky = h / sr.height;
          let holes = '';
          for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (node.getAttribute(COMBAT_EXEMPT_ATTR) === 'false') continue;
            // Nested exempt nodes are covered by their exempt ancestor's hole
            const outer = node.parentElement?.closest(`[${COMBAT_EXEMPT_ATTR}]`);
            if (outer && body.contains(outer)) continue;
            if (node.getClientRects().length === 0) continue;
            const r = node.getBoundingClientRect();
            const x0 = Math.max(0, (r.left - sr.left) * kx - HOLE_PAD);
            const y0 = Math.max(0, (r.top - sr.top) * ky - HOLE_PAD);
            const x1 = Math.min(w, (r.right - sr.left) * kx + HOLE_PAD);
            const y1 = Math.min(h, (r.bottom - sr.top) * ky + HOLE_PAD);
            if (x1 - x0 < 2 || y1 - y0 < 2) continue;
            holes += `<rect x='${round1(x0)}' y='${round1(y0)}' width='${round1(x1 - x0)}' height='${round1(y1 - y0)}' rx='2'/>`;
          }
          if (holes) {
            // Luminance mask inside the SVG (pure white / pure black) so overlapping holes stay holes
            const svg =
              `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>` +
              `<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${w}' height='${h}'>` +
              `<rect width='${w}' height='${h}' fill='#fff'/><g fill='#000'>${holes}</g></mask>` +
              `<rect width='${w}' height='${h}' fill='#fff' mask='url(#m)'/></svg>`;
            mask = svgUrl(svg);
          }
        }
      }
      if (mask !== lastMask) {
        lastMask = mask;
        applyMask(scrim, mask);
      }
    };

    const schedule = () => {
      if (timer === null) timer = setTimeout(compute, 80);
      // One more pass once entrance / expand animations have settled
      if (settle !== null) clearTimeout(settle);
      settle = setTimeout(() => {
        settle = null;
        compute();
      }, 650);
    };

    compute();
    schedule();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(schedule);
      ro.observe(body);
    }

    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver((records) => {
        for (let i = 0; i < records.length; i++) {
          const rec = records[i];
          // Text-node swaps (live readouts) never move layout boxes enough to matter: ignore them
          if (rec.type === 'attributes' || hasElementNodes(rec.addedNodes) || hasElementNodes(rec.removedNodes)) {
            schedule();
            return;
          }
        }
      });
      mo.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: [COMBAT_EXEMPT_ATTR] });
    }

    body.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);

    return () => {
      if (timer !== null) clearTimeout(timer);
      if (settle !== null) clearTimeout(settle);
      ro?.disconnect();
      mo?.disconnect();
      body.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      applyMask(scrim, '');
    };
  }, [bodyRef, scrimRef]);
}
