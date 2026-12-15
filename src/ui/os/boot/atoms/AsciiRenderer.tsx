import { useMemo } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { ASCII_TITLE } from '@/engine/config/TextAssets';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';

interface Props {
  step: number;
  /** Tailwind font-size class for the art (defaults to the legacy 11px). */
  sizeClass?: string;
  glow?: boolean;
}

// Static per-glyph colour classes; the boot-ascii-* animated variants live in BootStyles.
// Solid glyphs carry the letterforms, shade glyphs (░▒▓) are the "drip"/depth layer — colour
// is assigned by that structure (not uniformly at random) so the wordmark stays legible in
// every narrative phase.
const GREEN = { base: 'text-[#78F654]', anim: 'boot-ascii-g' };
const SHADE_GREEN = { base: 'text-[#2FA81E]', anim: '' };
const PURPLE = { base: 'text-[#BC86BA]', anim: 'boot-ascii-p' };
const SHADE_PURPLE = { base: 'text-[#7A3F82]', anim: '' };
const RED = { base: 'text-[#FF2D55]', anim: 'boot-ascii-r' };
const SHADE_RED = { base: 'text-[#8A0F2A]', anim: '' };

const SOLID = new Set(['█', '▀', '▄', '▌', '▐']);

/** Cheap deterministic hash so glyph colour/phase never changes between renders. */
const hash01 = (r: number, c: number) => {
  let h = Math.imul(r * 374761393 + c * 668265263, 1274126177);
  h ^= h >>> 13;
  return ((h >>> 0) % 1000) / 1000;
};

const pickTone = (step: number, char: string, rand: number) => {
  const solid = SOLID.has(char);
  if (step === 3) return solid ? (rand < 0.78 ? RED : GREEN) : SHADE_RED;
  if (step === 4) return solid ? (rand < 0.08 ? RED : rand < 0.72 ? PURPLE : GREEN) : SHADE_PURPLE;
  if (step >= 5) return solid ? (rand < 0.16 ? PURPLE : GREEN) : rand < 0.5 ? SHADE_PURPLE : SHADE_GREEN;
  return solid ? GREEN : SHADE_GREEN;
};

export const AsciiRenderer = ({ step, sizeClass = 'text-[11px]', glow = false }: Props) => {
  const graphicsMode = useStore((state) => state.graphicsMode);
  const isHigh = graphicsMode === 'HIGH';

  const grid = useMemo(() => {
    const rows = ASCII_TITLE.replace(/^\n/, '').replace(/\n$/, '').split('\n');
    return rows.map((row, r) =>
      row.split('').map((char, c) => {
        const rand = hash01(r + 1, c + 1);
        return { char, rand, delay: hash01(c + 7, r + 3) * 2 };
      })
    );
  }, []);

  return (
    <div
      className={clsx('font-mono font-bold leading-[0.95] whitespace-pre text-center select-none overflow-hidden shrink-0', sizeClass)}
      style={glow ? { textShadow: '0 0 12px currentColor, 0 0 2px currentColor' } : undefined}
    >
      {grid.map((row, rowIndex) => (
        <motion.div
          key={rowIndex}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.3, delay: rowIndex * 0.05 }}
        >
          {row.map((cell, charIndex) => {
            if (cell.char === ' ') return <span key={charIndex}> </span>;
            const tone = pickTone(step, cell.char, cell.rand);
            const animClass = isHigh ? tone.anim : '';
            return (
              <span
                key={charIndex}
                className={clsx('transition-colors duration-500', tone.base, animClass)}
                style={isHigh && animClass ? { animationDelay: `${cell.delay}s` } : undefined}
              >
                {cell.char}
              </span>
            );
          })}
        </motion.div>
      ))}
    </div>
  );
};
