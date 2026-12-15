'use client';

import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';

/** Mirrors PlayerAbilitySystem: while active, OVERDRIVE % == remaining / 5.5s. */
const OVERDRIVE_DURATION_S = 5.5;
const HEADER_TOTAL_H = 78; // header row + docked stage band
const FOOTER_H = 32;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t);

/**
 * OVERDRIVE spectacle. Every transient (shockwave rings, bloom flash, wordmark) is driven by
 * *simulation* time derived from the engine's draining OVERDRIVE meter, so it is pause-aware,
 * frame-rate independent and always in sync with the gameplay surge. All writes go straight to
 * the DOM from the GameStream subscription (no React re-renders per tick).
 */
export const OverdriveOverlay: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const reducedRef = useRef<boolean>(!!prefersReducedMotion);

  const rootRef = useRef<HTMLDivElement>(null);
  const tintRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const ring1Ref = useRef<HTMLDivElement>(null);
  const ring2Ref = useRef<HTMLDivElement>(null);
  const wordRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    reducedRef.current = !!prefersReducedMotion;
  }, [prefersReducedMotion]);

  useEffect(() => {
    let active = false;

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

    const paint = (pct: number) => {
      const root = rootRef.current;
      if (!root) return;
      if (!active) {
        root.style.display = 'none';
        return;
      }
      root.style.display = 'block';

      const remaining = (clamp01((pct || 0) / 100)) * OVERDRIVE_DURATION_S;
      const e = Math.max(0, OVERDRIVE_DURATION_S - remaining); // sim seconds since activation
      const reduced = reducedRef.current;

      // Sustained arena tint ramps in over 0.25s and fades in the last 0.4s
      const tintIn = clamp01(e / 0.25);
      const tintOut = clamp01(remaining / 0.4);
      if (tintRef.current) tintRef.current.style.opacity = String(tintIn * tintOut);

      // Bright bloom flash (0 -> 0.5s) + warm afterglow (0 -> 2.2s)
      if (flashRef.current) flashRef.current.style.opacity = String((reduced ? 0.35 : 0.95) * (1 - clamp01(e / 0.5)));
      if (glowRef.current) glowRef.current.style.opacity = String(0.75 * (1 - clamp01(e / 2.2)));

      // Shockwave ring 1: white-gold, 0 -> 1.6s
      if (ring1Ref.current) {
        const t = clamp01(e / 1.6);
        const s = 0.03 + 0.97 * easeOutCubic(t);
        ring1Ref.current.style.transform = `scale(${s.toFixed(4)})`;
        ring1Ref.current.style.opacity = reduced || t >= 1 ? '0' : String(Math.pow(1 - t, 0.85));
      }
      // Shockwave ring 2: cyan, trails by 0.25s, 2.3s long
      if (ring2Ref.current) {
        const t = clamp01((e - 0.25) / 2.3);
        const s = 0.03 + 0.97 * easeOutQuad(t);
        ring2Ref.current.style.transform = `scale(${s.toFixed(4)})`;
        ring2Ref.current.style.opacity = reduced || t <= 0 || t >= 1 ? '0' : String(0.9 * (1 - t));
      }

      // Wordmark: punch in (0 -> 0.2s), hold, fade 0.9s -> 2.0s
      if (wordRef.current) {
        const fadeIn = clamp01(e / 0.2);
        const fadeOut = 1 - clamp01((e - 0.9) / 1.1);
        const scale = reduced ? 1 : 0.82 + 0.26 * easeOutCubic(clamp01(e / 2.0));
        wordRef.current.style.opacity = String(fadeIn * fadeOut);
        wordRef.current.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(4)})`;
      }
    };

    sizeRings();
    const onResize = () => sizeRings();
    window.addEventListener('resize', onResize);

    const u1 = GameStream.subscribe('OVERDRIVE_ACTIVE', (v) => {
      active = v > 0;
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
    <div
      ref={rootRef}
      className="fixed inset-0 z-[65] pointer-events-none select-none overflow-hidden"
      style={{ display: 'none' }}
      aria-hidden="true"
      data-testid="overdrive-overlay"
    >
      {/* Sustained energy tint: gold/cyan vignette with pulsing edges */}
      <div ref={tintRef} className="absolute inset-0" style={{ opacity: 0 }}>
        <div
          className="absolute inset-0 meso-overdrive-edge"
          style={{
            background:
              'radial-gradient(ellipse 80% 76% at 50% 52%, rgba(255,215,0,0.035) 0%, transparent 46%, rgba(0,240,255,0.16) 74%, rgba(255,215,0,0.42) 100%)',
            boxShadow:
              'inset 0 0 110px rgba(255,215,0,0.42), inset 0 0 200px rgba(0,240,255,0.26), inset 0 0 8px rgba(255,240,170,0.95)',
          }}
        />
        {/* Energy rails along the arena edges */}
        <div className="absolute inset-0 meso-overdrive-edge">
          <div
            className="absolute inset-x-0 h-[3px]"
            style={{
              top: HEADER_TOTAL_H,
              background:
                'linear-gradient(90deg, rgba(255,215,0,0.95) 0%, rgba(0,240,255,0.9) 30%, #FFF6C2 50%, rgba(0,240,255,0.9) 70%, rgba(255,215,0,0.95) 100%)',
              boxShadow: '0 0 16px rgba(0,240,255,0.85), 0 0 32px rgba(255,215,0,0.6)',
            }}
          />
          <div
            className="absolute inset-x-0 h-[3px]"
            style={{
              bottom: FOOTER_H,
              background: 'linear-gradient(90deg, rgba(0,240,255,0.95) 0%, #FFF6C2 50%, rgba(0,240,255,0.95) 100%)',
              boxShadow: '0 0 16px rgba(255,215,0,0.8), 0 0 32px rgba(0,240,255,0.6)',
            }}
          />
          <div
            className="absolute left-0 w-[5px]"
            style={{
              top: HEADER_TOTAL_H,
              bottom: FOOTER_H,
              background: 'linear-gradient(180deg, #FFD700 0%, #00F0FF 35%, #FFF6C2 50%, #00F0FF 65%, #FFD700 100%)',
              boxShadow: '0 0 22px rgba(0,240,255,0.9), 0 0 40px rgba(255,215,0,0.5)',
            }}
          />
          <div
            className="absolute right-0 w-[5px]"
            style={{
              top: HEADER_TOTAL_H,
              bottom: FOOTER_H,
              background: 'linear-gradient(180deg, #FFD700 0%, #00F0FF 35%, #FFF6C2 50%, #00F0FF 65%, #FFD700 100%)',
              boxShadow: '0 0 22px rgba(0,240,255,0.9), 0 0 40px rgba(255,215,0,0.5)',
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
            className={`absolute w-10 h-10 border-[#FFD700] ${cls}`}
            style={{ ...pos, filter: 'drop-shadow(0 0 8px rgba(0,240,255,0.95))' }}
          />
        ))}
      </div>

      {/* Warm afterglow wash */}
      <div
        ref={glowRef}
        className="absolute inset-0"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,236,150,0.32) 0%, rgba(255,215,0,0.16) 35%, rgba(0,240,255,0.08) 65%, transparent 85%)',
        }}
      />

      {/* Shockwave rings (scaled from screen centre) */}
      <div
        ref={ring1Ref}
        className="absolute rounded-full will-change-transform"
        style={{
          opacity: 0,
          transform: 'scale(0.03)',
          background:
            'radial-gradient(circle closest-side, transparent 0%, transparent 84%, rgba(255,215,0,0.0) 85.5%, rgba(255,226,110,0.55) 88%, rgba(255,255,240,0.98) 90.5%, rgba(0,240,255,0.65) 92.5%, rgba(0,240,255,0.0) 96%, transparent 100%)',
        }}
      />
      <div
        ref={ring2Ref}
        className="absolute rounded-full will-change-transform"
        style={{
          opacity: 0,
          transform: 'scale(0.03)',
          background:
            'radial-gradient(circle closest-side, transparent 0%, transparent 88%, rgba(0,240,255,0.0) 89%, rgba(0,240,255,0.7) 92%, rgba(220,255,255,0.95) 93.5%, rgba(255,215,0,0.5) 95%, transparent 98%)',
        }}
      />

      {/* Bloom flash */}
      <div
        ref={flashRef}
        className="absolute inset-0"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,255,245,0.95) 0%, rgba(255,236,150,0.7) 16%, rgba(255,215,0,0.38) 34%, rgba(0,240,255,0.16) 58%, transparent 80%)',
        }}
      />

      {/* Wordmark */}
      <div
        ref={wordRef}
        className="absolute left-1/2 top-1/2 flex flex-col items-center gap-2 whitespace-nowrap"
        style={{ opacity: 0, transform: 'translate(-50%, -50%) scale(0.82)' }}
      >
        <span
          className="font-header font-black italic text-[88px] leading-none tracking-[0.14em] text-[#FFF6C2]"
          style={{
            textShadow:
              '0 0 18px rgba(255,215,0,0.95), 0 0 46px rgba(255,180,0,0.7), 4px 0 rgba(0,240,255,0.7), -4px 0 rgba(255,215,0,0.6), 0 2px 3px #000',
          }}
        >
          OVERDRIVE
        </span>
        <span
          className="px-3 py-1 bg-black/80 border border-[#FFD700] font-tech font-bold text-[15px] tracking-[0.32em] text-[#00F0FF]"
          style={{ boxShadow: '0 0 18px rgba(255,215,0,0.6)' }}
        >
          HYPER-CYCLE ENGAGED // {OVERDRIVE_DURATION_S.toFixed(1)}S
        </span>
      </div>
    </div>
  );
};

OverdriveOverlay.displayName = 'OverdriveOverlay';
