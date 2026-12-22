import dynamic from 'next/dynamic';
import { Power } from 'lucide-react';
import { clsx } from 'clsx';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { memo, useId, useRef, useState } from 'react';
import { UI_METRICS } from '@/engine/config/constants/UIConstants';
import { hpBand, litHpRatio, VITALS_COLORS } from './vitalsBands';
import { useInteractionZone } from '@/ui/sim/hooks/useInteractionZone';
import { motion } from 'framer-motion';

const MiniCrystalCanvas = dynamic(
  () => import('@/ui/sim/props/MiniCrystalCanvas').then((m) => m.MiniCrystalCanvas),
  { ssr: false }
);

export interface VitalsRingProps {
  health?: number;
  maxHealth?: number;
  isDead?: boolean;
}

/** One ring segment per HP point for small pools, otherwise 20 segments. */
const segmentsFor = (maxHp: number) => {
  const m = Math.round(maxHp);
  if (m >= 4 && m <= 40) return m;
  return 20;
};

const hpColor = (ratio: number): string => VITALS_COLORS[hpBand(ratio)];

/**
 * IDENTITY_CORE vitals: segmented HP ring around the live crystal. High-frequency
 * values (HP, reboot %) are pushed straight into CSS variables / text nodes so the ring
 * never re-renders React per tick. When the player is down the ring becomes the reboot target:
 * hovering the crystal fills PLAYER_REBOOT, drawn as the ring fill.
 */
export const VitalsRing = memo(({ health = 100, maxHealth = 100, isDead = false }: VitalsRingProps) => {
  // Interaction zone 'crystal': hovering this element while dead fills PLAYER_REBOOT.
  const rootRef = useInteractionZone('crystal');
  const rebootTextRef = useRef<HTMLSpanElement>(null);
  const maskId = `vitals-hp-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [deadState, setDeadState] = useState(isDead);
  const [segments, setSegments] = useState(() => segmentsFor(maxHealth));

  const hpRef = useRef(health);
  const maxHpRef = useRef(maxHealth);

  const updateHPUI = () => {
    const root = rootRef.current;
    if (!root) return;
    const max = maxHpRef.current;
    // Lit arc from the floored HP: the ring shows exactly the number in the readout (18.5 = 18.5 segments).
    const ratio = litHpRatio(hpRef.current, max);
    const color = hpColor(ratio);
    root.style.setProperty('--hp-progress', ratio.toString());
    root.style.setProperty('--hp-color', color);
  };

  useGameStream('PLAYER_MAX_HEALTH', (val) => {
    maxHpRef.current = val;
    const next = segmentsFor(val);
    setSegments((prev) => (prev === next ? prev : next));
    updateHPUI();
  });
  useGameStream('PLAYER_HEALTH', (hp) => {
    hpRef.current = hp;
    const dead = hp <= 0;
    setDeadState((prev) => (prev === dead ? prev : dead));
    updateHPUI();
  });
  useGameStream('PLAYER_REBOOT', (val) => {
    const p = Math.max(0, Math.min(100, val));
    rootRef.current?.style.setProperty('--reboot-progress', (p / 100).toString());
    if (rebootTextRef.current) rebootTextRef.current.textContent = `${Math.floor(p)}%`;
  });

  const size = UI_METRICS.VITALS.SIZE;
  const center = size / 2;
  const radiusHp = UI_METRICS.VITALS.RADIUS_HP;
  const stroke = UI_METRICS.VITALS.STROKE;
  const circHp = 2 * Math.PI * radiusHp;
  const segGap = segments > 24 ? 1.6 : 2.4;
  const segLen = Math.max(0.5, circHp / segments - segGap);
  const segDash = `${segLen} ${segGap}`;
  const initialRatio = maxHealth > 0 ? litHpRatio(health, maxHealth) : 1;

  return (
    <div
      ref={rootRef}
      data-reboot-crystal=""
      className={clsx('relative h-full max-h-40 min-h-[80px] aspect-square group', deadState && 'cursor-pointer')}
      aria-label={deadState ? 'Player signal lost: hover the core crystal to reboot' : 'Player vitals'}
      style={{
        '--hp-max': circHp,
        '--hp-progress': initialRatio,
        '--reboot-progress': 0,
        '--hp-color': hpColor(initialRatio),
      } as React.CSSProperties}
    >
      {/* Solid dark disc behind the segmented ring so the HP arc reads over any background */}
      <div aria-hidden="true" className="absolute inset-0 rounded-full bg-[#020403]/90 shadow-[0_0_0_1px_rgba(0,0,0,0.9),0_0_14px_rgba(0,0,0,0.85)]" />
      <div className={clsx('absolute inset-[6%] rounded-full bg-black/80 overflow-hidden transition-opacity duration-500 clip-circle', deadState ? 'opacity-90' : 'opacity-100')}>
        <MiniCrystalCanvas />
      </div>

      {/* Reboot read-out (always mounted so the text node can be driven by ref) */}
      <div className={clsx('absolute inset-0 flex items-center justify-center pointer-events-none z-20', deadState ? 'visible' : 'invisible')}>
        <div className="flex flex-col items-center gap-0.5 px-1.5 py-1 bg-black/45 rounded-sm">
          <Power className="w-5 h-5 text-[#FF3B30] drop-shadow-[0_0_6px_rgba(255,59,48,0.9)]" strokeWidth={3} />
          <span ref={rebootTextRef} className="font-header font-black text-[22px] leading-none text-[#7FF8FF] tabular-nums drop-shadow-[0_0_8px_rgba(0,240,255,0.6)]">0%</span>
          <span className="font-tech font-bold text-[10px] tracking-[0.18em] text-[#CFFCFF] leading-none">REBOOT</span>
        </div>
      </div>

      <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible" viewBox={`0 0 ${size} ${size}`}>
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={size} height={size}>
            <circle
              cx={center} cy={center} r={radiusHp}
              stroke="#fff" strokeWidth={stroke + 6} fill="none"
              strokeDasharray={circHp}
              transform={`rotate(-90 ${center} ${center})`}
              style={{
                strokeDashoffset: deadState
                  ? 'calc(var(--hp-max) * (1 - var(--reboot-progress)))'
                  : 'calc(var(--hp-max) * (1 - var(--hp-progress)))',
                transition: 'stroke-dashoffset 0.15s linear',
              }}
            />
          </mask>
        </defs>

        {/* HP track (all segments, dim) */}
        <circle
          cx={center} cy={center} r={radiusHp}
          stroke={deadState ? '#4a0d08' : '#1f2a1f'} strokeWidth={stroke + 1} fill="transparent"
          strokeDasharray={segDash}
          transform={`rotate(-90 ${center} ${center})`}
          className={deadState ? 'animate-pulse' : undefined}
        />
        {/* HP fill (or reboot progress while dead), segmented via the same dash pattern */}
        <circle
          cx={center} cy={center} r={radiusHp}
          strokeWidth={stroke + 1} fill="transparent"
          strokeDasharray={segDash}
          transform={`rotate(-90 ${center} ${center})`}
          mask={`url(#${maskId})`}
          style={{
            stroke: deadState ? VITALS_COLORS.REBOOT : 'var(--hp-color)',
            filter: deadState ? `drop-shadow(0 0 4px ${VITALS_COLORS.REBOOT})` : 'drop-shadow(0 0 3px var(--hp-color))',
            transition: 'stroke 0.2s ease',
          }}
        />

      </svg>
    </div>
  );
});

VitalsRing.displayName = 'VitalsRing';
