'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { GameStream } from '@/engine/state/GameStream';

export const OverdriveOverlay: React.FC = () => {
  const [isActive, setIsActive] = useState<boolean>(() => GameStream.get('OVERDRIVE_ACTIVE') > 0);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    return GameStream.subscribe('OVERDRIVE_ACTIVE', (val) => {
      const next = val > 0;
      setIsActive((prev) => (prev === next ? prev : next));
    });
  }, []);

  return (
    <div
      className="fixed inset-0 z-[65] pointer-events-none select-none overflow-hidden"
      aria-hidden="true"
      data-testid="overdrive-overlay"
    >
      <AnimatePresence>
        {isActive && (
          <motion.div
            key="overdrive-perimeter"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.12 : 0.25, ease: 'easeOut' }}
            className="relative w-full h-full"
          >
            {/* Electric Golden-Cyan Perimeter Vignette */}
            <motion.div
              animate={
                prefersReducedMotion
                  ? { opacity: 0.9 }
                  : { opacity: [0.76, 1, 0.76] }
              }
              transition={
                prefersReducedMotion
                  ? undefined
                  : { duration: 1.35, repeat: Infinity, ease: 'easeInOut' }
              }
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 84% 80% at 50% 50%, transparent 56%, rgba(0, 240, 255, 0.14) 84%, rgba(255, 215, 0, 0.28) 100%)',
                boxShadow:
                  'inset 0 0 80px rgba(255, 215, 0, 0.28), inset 0 0 140px rgba(0, 240, 255, 0.22), inset 0 0 6px rgba(255, 215, 0, 0.75)',
              }}
            />

            {/* Neon Edge Energy Strips */}
            <motion.div
              animate={
                prefersReducedMotion
                  ? { opacity: 0.85 }
                  : { opacity: [0.65, 1, 0.65] }
              }
              transition={
                prefersReducedMotion
                  ? undefined
                  : { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }
              }
              className="absolute inset-0"
            >
              {/* Top edge below OS Header */}
              <div
                className="absolute inset-x-0 top-[48px] h-[2px]"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(255,215,0,0.9) 0%, rgba(0,240,255,0.85) 35%, rgba(255,215,0,0.95) 50%, rgba(0,240,255,0.85) 65%, rgba(255,215,0,0.9) 100%)',
                  boxShadow: '0 0 14px rgba(0, 240, 255, 0.8), 0 0 24px rgba(255, 215, 0, 0.55)',
                }}
              />
              {/* Bottom edge above OS Footer */}
              <div
                className="absolute inset-x-0 bottom-[32px] h-[2px]"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(0,240,255,0.9) 0%, rgba(255,215,0,0.9) 50%, rgba(0,240,255,0.9) 100%)',
                  boxShadow: '0 0 14px rgba(255, 215, 0, 0.75), 0 0 24px rgba(0, 240, 255, 0.55)',
                }}
              />
              {/* Left side energy bar */}
              <div
                className="absolute left-0 top-[48px] bottom-[32px] w-[3px]"
                style={{
                  background:
                    'linear-gradient(180deg, #FFD700 0%, #00F0FF 35%, #FFD700 65%, #00F0FF 100%)',
                  boxShadow: '0 0 18px rgba(0, 240, 255, 0.85), 0 0 32px rgba(255, 215, 0, 0.45)',
                }}
              />
              {/* Right side energy bar */}
              <div
                className="absolute right-0 top-[48px] bottom-[32px] w-[3px]"
                style={{
                  background:
                    'linear-gradient(180deg, #FFD700 0%, #00F0FF 35%, #FFD700 65%, #00F0FF 100%)',
                  boxShadow: '0 0 18px rgba(0, 240, 255, 0.85), 0 0 32px rgba(255, 215, 0, 0.45)',
                }}
              />
            </motion.div>

            {/* Corner Tactical Brackets */}
            {/* Top-Left */}
            <div
              className="absolute top-[70px] left-3 w-8 h-8 border-t-2 border-l-2 border-[#FFD700]"
              style={{ filter: 'drop-shadow(0 0 8px rgba(0, 240, 255, 0.9))' }}
            >
              <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 bg-[#00F0FF] shadow-[0_0_8px_#00F0FF]" />
            </div>

            {/* Top-Right */}
            <div
              className="absolute top-[70px] right-3 w-8 h-8 border-t-2 border-r-2 border-[#FFD700]"
              style={{ filter: 'drop-shadow(0 0 8px rgba(0, 240, 255, 0.9))' }}
            >
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 bg-[#00F0FF] shadow-[0_0_8px_#00F0FF]" />
            </div>

            {/* Bottom-Left */}
            <div
              className="absolute bottom-[38px] left-3 w-8 h-8 border-b-2 border-l-2 border-[#00F0FF]"
              style={{ filter: 'drop-shadow(0 0 8px rgba(255, 215, 0, 0.9))' }}
            >
              <span className="absolute bottom-1.5 left-1.5 w-1.5 h-1.5 bg-[#FFD700] shadow-[0_0_8px_#FFD700]" />
            </div>

            {/* Bottom-Right */}
            <div
              className="absolute bottom-[38px] right-3 w-8 h-8 border-b-2 border-r-2 border-[#00F0FF]"
              style={{ filter: 'drop-shadow(0 0 8px rgba(255, 215, 0, 0.9))' }}
            >
              <span className="absolute bottom-1.5 right-1.5 w-1.5 h-1.5 bg-[#FFD700] shadow-[0_0_8px_#FFD700]" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

OverdriveOverlay.displayName = 'OverdriveOverlay';
