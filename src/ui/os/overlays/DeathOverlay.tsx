'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MousePointer2, Unplug } from 'lucide-react';
import { GameStream } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';

interface CrystalTarget {
  x: number;
  y: number;
  r: number;
}

/**
 * Finds the IDENTITY_CORE reboot crystal on screen (the VitalsRing root is the crystal hover zone).
 * Prefers an explicit data attribute, then the ring root (it carries the --hp-progress CSS var
 * inline), then the legacy level-curve SVG.
 */
const locateCrystal = (): CrystalTarget | null => {
  if (typeof document === 'undefined') return null;
  let el: Element | null = document.querySelector('[data-reboot-crystal]');
  if (!el) {
    const scope = document.querySelector('[data-panel-id="identity"]') ?? document;
    el = scope.querySelector('[style*="--hp-progress"]');
  }
  if (!el) {
    const curve = document.getElementById('levelCurve');
    el = curve?.closest('svg')?.parentElement ?? null;
  }
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
    r: Math.round(Math.max(rect.width, rect.height) / 2),
  };
};

/**
 * Player death presentation (PLAYER_HEALTH <= 0). Full-screen but non-blocking
 * (pointer-events: none) so the cursor can still reach the crystal: red/desaturated tint with a
 * spotlight on the reboot crystal, scanline flicker, a large central SIGNAL_LOST card with the
 * reboot instruction, and a progress bar bound to PLAYER_REBOOT (0..100).
 */
export const DeathOverlay: React.FC = () => {
  const isZenMode = useGameStore((s) => s.isZenMode);
  const [isDead, setIsDead] = useState(() => GameStream.get('PLAYER_HEALTH') <= 0);
  const [isFailure, setIsFailure] = useState(() => GameStream.get('SYSTEM_INTEGRITY') <= 0);
  const [target, setTarget] = useState<CrystalTarget | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const unsubs = [
      GameStream.subscribe('PLAYER_HEALTH', (hp) => {
        const dead = hp <= 0;
        setIsDead((prev) => (prev === dead ? prev : dead));
      }),
      GameStream.subscribe('SYSTEM_INTEGRITY', (v) => {
        const failed = v <= 0;
        setIsFailure((prev) => (prev === failed ? prev : failed));
      }),
      GameStream.subscribe('PLAYER_REBOOT', (v) => {
        const pct = Math.max(0, Math.min(100, v || 0));
        if (barRef.current) barRef.current.style.transform = `scaleX(${pct / 100})`;
        if (pctRef.current) pctRef.current.textContent = `${Math.floor(pct)}%`;
        if (statusRef.current) statusRef.current.textContent = pct > 0 ? 'REBOOTING SHIP' : 'AWAITING OPERATOR';
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const visible = isDead && !isFailure && !isZenMode;

  // Paint current reboot progress the moment the card mounts.
  useLayoutEffect(() => {
    if (!visible) return;
    const pct = Math.max(0, Math.min(100, GameStream.get('PLAYER_REBOOT') || 0));
    if (barRef.current) barRef.current.style.transform = `scaleX(${pct / 100})`;
    if (pctRef.current) pctRef.current.textContent = `${Math.floor(pct)}%`;
    if (statusRef.current) statusRef.current.textContent = pct > 0 ? 'REBOOTING SHIP' : 'AWAITING OPERATOR';
  }, [visible]);

  // Track the crystal position while dead (layout can scale / shake).
  useEffect(() => {
    if (!visible) return;
    let raf = 0;
    const measure = () => {
      const next = locateCrystal();
      setTarget((prev) => {
        if (!next) return prev === null ? prev : null;
        if (prev && Math.abs(prev.x - next.x) < 2 && Math.abs(prev.y - next.y) < 2 && Math.abs(prev.r - next.r) < 2) {
          return prev;
        }
        return next;
      });
    };
    raf = requestAnimationFrame(measure);
    const interval = setInterval(measure, 400);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(interval);
      window.removeEventListener('resize', measure);
    };
  }, [visible]);

  if (!visible) return null;

  const hole = target ? Math.max(48, target.r + 18) : 0;
  const spotlightMask = target
    ? `radial-gradient(circle at ${target.x}px ${target.y}px, transparent 0px, transparent ${hole}px, #000 ${hole + 46}px)`
    : undefined;

  return (
    <>
      {/* Desaturate the world (luminosity kept). Must be its own stacking-level element so the
          blend reaches the arena/panels underneath; spotlight left open over the crystal. */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[72] pointer-events-none"
        style={{
          backgroundColor: 'rgb(128,128,128)',
          mixBlendMode: 'saturation',
          opacity: 0.78,
          maskImage: spotlightMask,
          WebkitMaskImage: spotlightMask,
        }}
      />
      <div
        className="fixed inset-0 z-[73] pointer-events-none select-none"
        role="alert"
        aria-live="assertive"
        data-testid="death-overlay"
      >
        {/* Red signal-loss tint */}
        <div
          className="absolute inset-0 meso-signal-flicker"
          style={{
            background:
              'radial-gradient(ellipse 70% 65% at 50% 50%, rgba(90,10,6,0.22) 0%, rgba(140,18,10,0.38) 62%, rgba(60,6,4,0.72) 100%)',
            boxShadow: 'inset 0 0 160px rgba(255,59,48,0.45)',
            maskImage: spotlightMask,
            WebkitMaskImage: spotlightMask,
          }}
        />
        {/* Scanlines + rolling interference band */}
        <div
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(0,0,0,0.38) 0px, rgba(0,0,0,0.38) 1px, transparent 1px, transparent 3px)',
          }}
        />
        <div
          className="absolute inset-x-0 h-[14vh] meso-scanline-roll"
          style={{ top: 0, background: 'linear-gradient(180deg, transparent, rgba(255,90,60,0.14), transparent)' }}
        />

        {/* Crystal target marker */}
        {target && (
          <div className="absolute" style={{ left: target.x, top: target.y, width: 0, height: 0 }}>
            <div
              className="absolute rounded-full border-2 border-[#00F0FF] meso-target-ping"
              style={{
                width: hole * 2,
                height: hole * 2,
                left: -hole,
                top: -hole,
                boxShadow: '0 0 18px rgba(0,240,255,0.8), inset 0 0 18px rgba(0,240,255,0.5)',
              }}
            />
            <div
              className="absolute rounded-full border border-dashed border-white/80"
              style={{ width: hole * 2, height: hole * 2, left: -hole, top: -hole }}
            />
            <div
              className="absolute flex items-center gap-1.5 px-2 py-1 bg-black/90 border border-[#00F0FF] font-tech font-bold text-[12px] tracking-[0.12em] text-[#CFFCFF] whitespace-nowrap shadow-[0_0_14px_rgba(0,240,255,0.55)]"
              style={{ left: 0, top: hole + 10, transform: 'translateX(-50%)' }}
            >
              <MousePointer2 size={13} className="text-[#00F0FF] fill-[#00F0FF]/40" aria-hidden="true" />
              HOVER HERE TO REBOOT
            </div>
          </div>
        )}

        {/* Central SIGNAL_LOST card */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="relative w-[min(500px,86vw)] px-7 pt-5 pb-6 bg-[#0A0004]/88 border-2 border-critical-red overflow-hidden"
            style={{
              boxShadow: '0 0 40px rgba(255,59,48,0.55), inset 0 0 30px rgba(255,59,48,0.22)',
              clipPath:
                'polygon(14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px), 0 14px)',
            }}
          >
            <div
              className="absolute inset-x-0 top-0 h-[5px]"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(-45deg, rgba(255,59,48,0.9) 0px, rgba(255,59,48,0.9) 7px, rgba(20,0,6,0.95) 7px, rgba(20,0,6,0.95) 14px)',
              }}
            />
            <div className="absolute inset-0 bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.3)_50%)] bg-[length:100%_4px] opacity-50" />

            <div className="relative z-10 flex flex-col items-center text-center gap-3">
              <div className="flex items-center gap-2 font-tech text-[13px] font-bold tracking-[0.22em] text-[#FF7A6E]">
                <Unplug size={16} className="meso-danger-pulse-fast" aria-hidden="true" />
                PILOT LINK SEVERED // WEAPONS OFFLINE
              </div>

              <div className="relative meso-glitch-shift">
                <span
                  className="block font-header font-black text-[54px] leading-none tracking-[0.08em] text-critical-red meso-signal-flicker"
                  style={{
                    textShadow: '3px 0 rgba(0,240,255,0.55), -3px 0 rgba(255,255,255,0.45), 0 0 24px rgba(255,59,48,0.9)',
                  }}
                >
                  SIGNAL_LOST
                </span>
              </div>

              <div className="flex items-center gap-2 px-3 py-1.5 bg-black/80 border border-[#00F0FF]/70 font-tech text-[15px] font-bold tracking-[0.1em] text-white">
                <MousePointer2 size={16} className="text-[#00F0FF] fill-[#00F0FF]/40 shrink-0" aria-hidden="true" />
                HOVER IDENTITY_CORE CRYSTAL TO REBOOT
              </div>

              <div className="w-full flex flex-col gap-1.5 mt-1">
                <div className="flex items-center justify-between font-tech text-[12px] font-bold tracking-[0.16em]">
                  <span ref={statusRef} className="text-[#7FF8FF]">
                    AWAITING OPERATOR
                  </span>
                  <span ref={pctRef} className="text-white tabular-nums">
                    0%
                  </span>
                </div>
                <div className="relative h-3.5 w-full bg-black border border-[#00F0FF]/60 overflow-hidden">
                  <div
                    ref={barRef}
                    className="absolute inset-0 origin-left transition-transform duration-100 ease-linear"
                    style={{
                      transform: 'scaleX(0)',
                      // Reboot = the player's own repair cyan (no yellow UI)
                      background: 'linear-gradient(90deg, #00343A 0%, #00C8E0 60%, #FFFFFF 100%)',
                      boxShadow: '0 0 12px rgba(0,240,255,0.8)',
                    }}
                  />
                  <div
                    className="absolute inset-0 opacity-50"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(90deg, transparent 0px, transparent 22px, rgba(0,0,0,0.9) 22px, rgba(0,0,0,0.9) 24px)',
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

DeathOverlay.displayName = 'DeathOverlay';
