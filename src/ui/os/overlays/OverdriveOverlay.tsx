'use client';

import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';
import {
  OD_TARGET_ATTR,
  OD_TITLE_HOLD_END,
  OD_TITLE_LAND,
  OD_TITLE_SLAM_IN,
  overdriveElapsed,
  overdriveRemaining,
} from '@/ui/config/OverdriveTimeline';

const HEADER_TOTAL_H = 78; // header row + docked stage band
const FOOTER_H = 32;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * OVERDRIVE spectacle.
 *
 * - The OVERDRIVE title slams over the arena for ~300ms, then shrinks and flies into the stage
 *   band's countdown chip (the single overdrive readout), so the arena centre is clear again.
 * - The sustained energy tint lives on the screen EDGES only (vignette, rails, brackets); the
 *   arena centre is never colour-graded, so the player ship always reads as itself.
 *
 * Every transient is driven by *simulation* time derived from the engine's draining OVERDRIVE
 * meter (pause-aware, frame-rate independent). All writes go straight to the DOM from the
 * GameStream subscription — no React re-renders per tick.
 */
export const OverdriveOverlay: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const reducedRef = useRef<boolean>(!!prefersReducedMotion);

  const rootRef = useRef<HTMLDivElement>(null);
  const tintRef = useRef<HTMLDivElement>(null);
  const edgeFlashRef = useRef<HTMLDivElement>(null);
  const ring1Ref = useRef<HTMLDivElement>(null);
  const ring2Ref = useRef<HTMLDivElement>(null);
  const titleLayerRef = useRef<HTMLDivElement>(null);
  const wordRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    reducedRef.current = !!prefersReducedMotion;
  }, [prefersReducedMotion]);

  useEffect(() => {
    let active = false;
    // Flight target, measured once per activation (layout read only when the flight starts)
    let flight: { dx: number; dy: number; scale: number } | null = null;

    const sizeRings = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const d = Math.ceil(Math.hypot(w, h) * 1.04);
      for (const el of [ring1Ref.current, ring2Ref.current]) {
        if (!el) continue;
        el.style.width = `${d}px`;
        el.style.height = `${d}px`;
        el.style.left = `${Math.round(w / 2 - d / 2)}px`;
        el.style.top = `${Math.round(h / 2 - d / 2)}px`;
      }
    };

    /** Returns the flight; only caches it once the band chip is actually laid out. */
    const measureFlight = (): { dx: number; dy: number; scale: number } => {
      const word = wordRef.current;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const wordW = word ? Math.max(1, word.offsetWidth) : 800;
      const target = document.querySelector<HTMLElement>(`[${OD_TARGET_ATTR}]`);
      const rect = target ? target.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) {
        flight = {
          dx: rect.left + rect.width / 2 - w / 2,
          dy: rect.top + rect.height / 2 - h / 2,
          scale: Math.max(0.06, Math.min(0.4, (rect.width * 0.9) / wordW)),
        };
        return flight;
      }
      // Chip not laid out yet: aim at its usual spot (right end of the stage band), retry next tick
      return { dx: w / 2 - 90, dy: HEADER_TOTAL_H - 15 - h / 2, scale: Math.max(0.06, 120 / wordW) };
    };

    const paint = (pct: number) => {
      const root = rootRef.current;
      const titleLayer = titleLayerRef.current;
      if (!root || !titleLayer) return;
      if (!active) {
        root.style.display = 'none';
        titleLayer.style.display = 'none';
        flight = null;
        return;
      }
      root.style.display = 'block';

      const remaining = overdriveRemaining(pct);
      const e = overdriveElapsed(pct); // sim seconds since activation
      const reduced = reducedRef.current;

      // Sustained EDGE tint ramps in over 0.25s and fades in the last 0.4s
      const tintIn = clamp01(e / 0.25);
      const tintOut = clamp01(remaining / 0.4);
      if (tintRef.current) tintRef.current.style.opacity = String(tintIn * tintOut);

      // Activation slam: bright edge flash (centre stays clear), gone by 0.45s
      if (edgeFlashRef.current) {
        const k = 1 - clamp01(e / 0.45);
        edgeFlashRef.current.style.opacity = String((reduced ? 0.35 : 0.9) * k * k);
      }

      // Shockwave ring 1: white-cyan, 0 -> 1.6s
      if (ring1Ref.current) {
        const t = clamp01(e / 1.6);
        const s = 0.03 + 0.97 * easeOutCubic(t);
        ring1Ref.current.style.transform = `scale(${s.toFixed(4)})`;
        ring1Ref.current.style.opacity = reduced || t >= 1 ? '0' : String(0.9 * Math.pow(1 - t, 0.85));
      }
      // Shockwave ring 2: cyan, trails by 0.25s, 2.3s long
      if (ring2Ref.current) {
        const t = clamp01((e - 0.25) / 2.3);
        const s = 0.03 + 0.97 * easeOutQuad(t);
        ring2Ref.current.style.transform = `scale(${s.toFixed(4)})`;
        ring2Ref.current.style.opacity = reduced || t <= 0 || t >= 1 ? '0' : String(0.75 * (1 - t));
      }

      // Title: slam (0 -> 0.1s), hold (-> 0.3s), shrink + fly into the band chip (-> 0.62s)
      const word = wordRef.current;
      if (!word) return;
      if (e >= OD_TITLE_LAND) {
        titleLayer.style.display = 'none';
        return;
      }
      titleLayer.style.display = 'block';

      if (subRef.current) {
        subRef.current.style.opacity = String(1 - clamp01((e - OD_TITLE_HOLD_END + 0.06) / 0.08));
      }

      if (reduced) {
        const fadeIn = clamp01(e / OD_TITLE_SLAM_IN);
        const fadeOut = 1 - clamp01((e - OD_TITLE_HOLD_END) / (OD_TITLE_LAND - OD_TITLE_HOLD_END));
        word.style.opacity = String(fadeIn * fadeOut);
        word.style.transform = 'translate(-50%, -50%)';
        return;
      }

      if (e < OD_TITLE_SLAM_IN) {
        const k = clamp01(e / OD_TITLE_SLAM_IN);
        const s = 1.55 - 0.55 * easeOutCubic(k);
        word.style.opacity = String(Math.min(1, k * 1.6));
        word.style.transform = `translate(-50%, -50%) scale(${s.toFixed(4)})`;
      } else if (e < OD_TITLE_HOLD_END) {
        const k = clamp01((e - OD_TITLE_SLAM_IN) / (OD_TITLE_HOLD_END - OD_TITLE_SLAM_IN));
        word.style.opacity = '1';
        word.style.transform = `translate(-50%, -50%) scale(${(1 - 0.04 * k).toFixed(4)})`;
      } else {
        const f = flight ?? measureFlight();
        const t = clamp01((e - OD_TITLE_HOLD_END) / (OD_TITLE_LAND - OD_TITLE_HOLD_END));
        const p = easeInOutCubic(t);
        const s = 0.96 + (f.scale - 0.96) * p;
        word.style.opacity = String(1 - clamp01((t - 0.72) / 0.28));
        word.style.transform = `translate(calc(-50% + ${(f.dx * p).toFixed(1)}px), calc(-50% + ${(f.dy * p).toFixed(1)}px)) scale(${s.toFixed(4)})`;
      }
    };

    sizeRings();
    const onResize = () => {
      sizeRings();
      flight = null;
    };
    window.addEventListener('resize', onResize);

    const u1 = GameStream.subscribe('OVERDRIVE_ACTIVE', (v) => {
      const next = v > 0;
      if (next !== active) flight = null;
      active = next;
      paint(GameStream.get('OVERDRIVE'));
    });
    const u2 = GameStream.subscribe('OVERDRIVE', (v) => {
      if (active) paint(v);
    });

    return () => {
      window.removeEventListener('resize', onResize);
      u1();
      u2();
    };
  }, []);

  return (
    <>
      <div
        ref={rootRef}
        className="fixed inset-0 z-[65] pointer-events-none select-none overflow-hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        data-testid="overdrive-overlay"
      >
        {/* Sustained energy tint — EDGES ONLY. The arena centre is left un-graded. */}
        <div ref={tintRef} className="absolute inset-0" style={{ opacity: 0 }}>
          <div
            className="absolute inset-0 meso-overdrive-edge"
            style={{
              background:
                'radial-gradient(ellipse 88% 84% at 50% 52%, transparent 0%, transparent 62%, rgba(0,240,255,0.08) 80%, rgba(0,240,255,0.26) 100%)',
              boxShadow:
                'inset 0 0 56px rgba(0,240,255,0.36), inset 0 0 120px rgba(0,240,255,0.12), inset 0 0 6px rgba(235,255,255,0.95)',
            }}
          />
          {/* Energy rails along the arena edges */}
          <div className="absolute inset-0 meso-overdrive-edge">
            <div
              className="absolute inset-x-0 h-[3px]"
              style={{
                top: HEADER_TOTAL_H,
                background:
                  'linear-gradient(90deg, rgba(255,255,255,0.95) 0%, rgba(0,240,255,0.9) 30%, #FFFFFF 50%, rgba(0,240,255,0.9) 70%, rgba(255,255,255,0.95) 100%)',
                boxShadow: '0 0 14px rgba(0,240,255,0.8), 0 0 26px rgba(255,255,255,0.35)',
              }}
            />
            <div
              className="absolute inset-x-0 h-[3px]"
              style={{
                bottom: FOOTER_H,
                background: 'linear-gradient(90deg, rgba(0,240,255,0.95) 0%, #FFFFFF 50%, rgba(0,240,255,0.95) 100%)',
                boxShadow: '0 0 14px rgba(255,255,255,0.55), 0 0 26px rgba(0,240,255,0.5)',
              }}
            />
            <div
              className="absolute left-0 w-[5px]"
              style={{
                top: HEADER_TOTAL_H,
                bottom: FOOTER_H,
                background: 'linear-gradient(180deg, #FFFFFF 0%, #00F0FF 35%, #FFFFFF 50%, #00F0FF 65%, #FFFFFF 100%)',
                boxShadow: '0 0 20px rgba(0,240,255,0.85), 0 0 34px rgba(255,255,255,0.3)',
              }}
            />
            <div
              className="absolute right-0 w-[5px]"
              style={{
                top: HEADER_TOTAL_H,
                bottom: FOOTER_H,
                background: 'linear-gradient(180deg, #FFFFFF 0%, #00F0FF 35%, #FFFFFF 50%, #00F0FF 65%, #FFFFFF 100%)',
                boxShadow: '0 0 20px rgba(0,240,255,0.85), 0 0 34px rgba(255,255,255,0.3)',
              }}
            />
          </div>
          {/* Corner brackets */}
          {(
            [
              { pos: { top: HEADER_TOTAL_H + 10, left: 12 }, cls: 'border-t-[3px] border-l-[3px]' },
              { pos: { top: HEADER_TOTAL_H + 10, right: 12 }, cls: 'border-t-[3px] border-r-[3px]' },
              { pos: { bottom: FOOTER_H + 10, left: 12 }, cls: 'border-b-[3px] border-l-[3px]' },
              { pos: { bottom: FOOTER_H + 10, right: 12 }, cls: 'border-b-[3px] border-r-[3px]' },
            ] as const
          ).map(({ pos, cls }, i) => (
            <div
              key={`odc-${i}`}
              className={`absolute w-10 h-10 border-white ${cls}`}
              style={{ ...pos, filter: 'drop-shadow(0 0 8px rgba(0,240,255,0.95))' }}
            />
          ))}
        </div>

        {/* Activation slam: edge-weighted flash (hollow centre) */}
        <div
          ref={edgeFlashRef}
          className="absolute inset-0"
          style={{
            opacity: 0,
            background:
              'radial-gradient(ellipse 80% 76% at 50% 52%, transparent 0%, transparent 46%, rgba(160,250,255,0.2) 68%, rgba(235,255,255,0.72) 100%)',
          }}
        />

        {/* Shockwave rings (scaled from screen centre; thin, so they pass over the player) */}
        <div
          ref={ring1Ref}
          className="absolute rounded-full will-change-transform"
          style={{
            opacity: 0,
            transform: 'scale(0.03)',
            background:
              'radial-gradient(circle closest-side, transparent 0%, transparent 86%, rgba(255,255,255,0.0) 87.5%, rgba(200,250,255,0.5) 89.5%, rgba(255,255,255,0.95) 91%, rgba(0,240,255,0.6) 92.5%, rgba(0,240,255,0.0) 95%, transparent 100%)',
          }}
        />
        <div
          ref={ring2Ref}
          className="absolute rounded-full will-change-transform"
          style={{
            opacity: 0,
            transform: 'scale(0.03)',
            background:
              'radial-gradient(circle closest-side, transparent 0%, transparent 89%, rgba(0,240,255,0.0) 90%, rgba(0,240,255,0.65) 92%, rgba(220,255,255,0.9) 93.2%, rgba(0,240,255,0.35) 94.5%, transparent 97%)',
          }}
        />
      </div>

      {/* Title layer sits above the OS header so the wordmark can visibly land in the stage band */}
      <div
        ref={titleLayerRef}
        className="fixed inset-0 z-[90] pointer-events-none select-none overflow-hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
      >
        <div
          ref={wordRef}
          className="absolute left-1/2 top-1/2 whitespace-nowrap origin-center will-change-transform"
          style={{ opacity: 0, transform: 'translate(-50%, -50%) scale(1.55)' }}
        >
          <span
            className="block font-header font-black italic text-[88px] leading-none tracking-[0.14em] text-white"
            style={{
              textShadow:
                '0 0 16px rgba(0,240,255,0.9), 0 0 36px rgba(0,240,255,0.5), 4px 0 rgba(0,240,255,0.65), -4px 0 rgba(255,255,255,0.45), 0 2px 3px #000',
            }}
          >
            OVERDRIVE
          </span>
          <span
            ref={subRef}
            className="absolute left-1/2 top-full mt-2 -translate-x-1/2 px-3 py-1 bg-black/85 border border-white font-tech font-bold text-[15px] tracking-[0.32em] text-[#00F0FF]"
            style={{ boxShadow: '0 0 16px rgba(0,240,255,0.55)' }}
          >
            HYPER-CYCLE ENGAGED
          </span>
        </div>
      </div>
    </>
  );
};

OverdriveOverlay.displayName = 'OverdriveOverlay';
