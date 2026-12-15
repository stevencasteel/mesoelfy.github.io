import dynamic from 'next/dynamic';
import { Power } from 'lucide-react';
import { clsx } from 'clsx';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { memo, useId, useRef, useState } from 'react';
import { UI_METRICS } from '@/engine/config/constants/UIConstants';
import { formatHp, hpBand, litHpRatio, VITALS_COLORS } from './vitalsBands';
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
  level?: number;
}

/** One ring segment per HP point for small pools, otherwise 20 segments. */
const segmentsFor = (maxHp: number) => {
  const m = Math.round(maxHp);
  if (m >= 4 && m <= 40) return m;
  return 20;
};

const hpColor = (ratio: number): string => VITALS_COLORS[hpBand(ratio)];
const hpStatus = (ratio: number): string => hpBand(ratio);

/**
 * IDENTITY_CORE vitals: segmented HP ring + XP ring around the live crystal. High-frequency
 * values (HP, XP, reboot %) are pushed straight into CSS variables / text nodes so the ring
 * never re-renders React per tick. When the player is down the ring becomes the reboot target:
 * hovering the crystal fills PLAYER_REBOOT, drawn as the ring fill. See VitalsReadout for the
 * numeric strip that sits under the ring.
 */
export const VitalsRing = memo(({ health = 100, maxHealth = 100, isDead = false, level = 1 }: VitalsRingProps) => {
  // Interaction zone 'crystal': hovering this element while dead fills PLAYER_REBOOT.
  const rootRef = useInteractionZone('crystal');
  const levelRef = useRef<SVGTSpanElement>(null);
  const rebootTextRef = useRef<HTMLSpanElement>(null);
  const maskId = `vitals-hp-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [deadState, setDeadState] = useState(isDead);
  const [segments, setSegments] = useState(() => segmentsFor(maxHealth));

  const hpRef = useRef(health);
  const maxHpRef = useRef(maxHealth);
  const xpRef = useRef(0);
  const xpMaxRef = useRef(100);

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

  const updateXPUI = () => {
    const root = rootRef.current;
    if (!root) return;
    const ratio = xpMaxRef.current > 0 ? xpRef.current / xpMaxRef.current : 0;
    root.style.setProperty('--xp-progress', Math.max(0, Math.min(1, ratio)).toString());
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
  useGameStream('XP_NEXT', (v) => { xpMaxRef.current = v; updateXPUI(); });
  useGameStream('XP', (v) => { xpRef.current = v; updateXPUI(); });
  useGameStream('LEVEL', (lvl) => { if (levelRef.current) levelRef.current.textContent = `LVL_${lvl.toString().padStart(2, '0')}`; });
  useGameStream('PLAYER_REBOOT', (val) => {
    const p = Math.max(0, Math.min(100, val));
    rootRef.current?.style.setProperty('--reboot-progress', (p / 100).toString());
    if (rebootTextRef.current) rebootTextRef.current.textContent = `${Math.floor(p)}%`;
  });

  const size = UI_METRICS.VITALS.SIZE;
  const center = size / 2;
  const radiusHp = UI_METRICS.VITALS.RADIUS_HP;
  const radiusXp = UI_METRICS.VITALS.RADIUS_XP;
  const stroke = UI_METRICS.VITALS.STROKE;
  const circHp = 2 * Math.PI * radiusHp;
  const circXp = 2 * Math.PI * radiusXp;
  const segGap = segments > 24 ? 1.6 : 2.4;
  const segLen = Math.max(0.5, circHp / segments - segGap);
  const segDash = `${segLen} ${segGap}`;
  const initialRatio = maxHealth > 0 ? litHpRatio(health, maxHealth) : 1;

  return (
    <div
      ref={rootRef}
      data-reboot-crystal=""
      // COMBAT-EXEMPT: the HP ring + crystal (and the reboot target while down) stay fully lit above the combat scrim
      data-combat-exempt=""
      className={clsx('relative w-40 h-auto aspect-square max-w-[48%] shrink-0 group', deadState && 'cursor-pointer')}
      aria-label={deadState ? 'Player signal lost: hover the core crystal to reboot' : 'Player vitals'}
      style={{
        '--hp-max': circHp,
        '--xp-max': circXp,
        '--hp-progress': initialRatio,
        '--xp-progress': 0,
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
          <path id={`${maskId}-lvl`} d="M 25,80 A 55,55 0 0,0 135,80" />
        </defs>

        {/* HP track (all segments, dim) */}
        <circle
          cx={center} cy={center} r={radiusHp}
          stroke={deadState ? '#4a0d08' : '#1f2a1f'} strokeWidth={stroke + 1} fill="transparent"
          strokeDasharray={segDash}
          transform={`rotate(-90 ${center} ${center})`}
          className={deadState ? 'animate-pulse' : undefined}
        />
        {/* XP track */}
        <circle cx={center} cy={center} r={radiusXp} stroke="#1a1a1a" strokeWidth={stroke} fill="transparent" strokeDasharray="2 4" />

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

        <circle
          cx={center} cy={center} r={radiusXp}
          stroke={VITALS_COLORS.XP} strokeOpacity={0.85} strokeWidth={stroke} fill="transparent"
          strokeDasharray={circXp}
          strokeLinecap="round"
          transform={`rotate(-90 ${center} ${center})`}
          style={{
            strokeDashoffset: 'calc(var(--xp-max) * (1 - var(--xp-progress)))',
            transition: 'stroke-dashoffset 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
          }}
        />

        <text fontSize="11" fontWeight="bold" letterSpacing="2.5" fill={VITALS_COLORS.XP_TEXT} style={{ fontFamily: 'var(--font-jetbrains), monospace', filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.9))' }}>
          <textPath href={`#${maskId}-lvl`} startOffset="50%" textAnchor="middle">
            <tspan ref={levelRef}>LVL_{level.toString().padStart(2, '0')}</tspan>
          </textPath>
        </text>
      </svg>
    </div>
  );
});

VitalsRing.displayName = 'VitalsRing';

/**
 * Numeric HP strip under the vitals ring ("HP 12 / 20 STABLE"). While the player is down it
 * turns into a bold pulsing SIGNAL_LOST call-out that tells the player where to go.
 * Both variants stay mounted (visibility toggled) so the text nodes can be driven by ref.
 */
export const VitalsReadout = memo(() => {
  const rootRef = useRef<HTMLDivElement>(null);
  const hpTextRef = useRef<HTMLSpanElement>(null);
  const hpMaxTextRef = useRef<HTMLSpanElement>(null);
  const hpStatusRef = useRef<HTMLSpanElement>(null);
  const rebootBarRef = useRef<HTMLDivElement>(null);
  const hpRef = useRef(100);
  const maxRef = useRef(100);
  const [isDead, setIsDead] = useState(false);

  const sync = () => {
    const max = maxRef.current;
    // Floored to one decimal (never rounded up): engine 18.5 reads "18.5", same as the ring + HULL chip.
    const ratio = litHpRatio(hpRef.current, max);
    rootRef.current?.style.setProperty('--hp-color', hpColor(ratio));
    if (hpTextRef.current) hpTextRef.current.textContent = formatHp(hpRef.current);
    if (hpMaxTextRef.current) hpMaxTextRef.current.textContent = formatHp(max);
    if (hpStatusRef.current) hpStatusRef.current.textContent = hpStatus(ratio);
  };

  useGameStream('PLAYER_MAX_HEALTH', (v) => { maxRef.current = v; sync(); });
  useGameStream('PLAYER_HEALTH', (v) => {
    hpRef.current = v;
    const dead = v <= 0;
    setIsDead((prev) => (prev === dead ? prev : dead));
    sync();
  });
  useGameStream('PLAYER_REBOOT', (v) => {
    if (rebootBarRef.current) rebootBarRef.current.style.transform = `scaleX(${Math.max(0, Math.min(100, v)) / 100})`;
  });

  return (
    <div
      ref={rootRef}
      // COMBAT-EXEMPT key readout (PLAYER_HP): sits above the combat scrim, fully readable
      data-combat-exempt=""
      className="relative w-full h-8"
      style={{ '--hp-color': VITALS_COLORS.STABLE } as React.CSSProperties}
      role="status"
      aria-live="polite"
    >
      {/* Solid dark backing plate + text-shadow so the readout survives entities / glow passing over it */}
      <div className={clsx('absolute inset-0 flex items-center justify-between gap-3 px-3 border border-white/25 bg-[#020403]/[0.96] shadow-[0_0_0_1px_rgba(0,0,0,0.9)] meso-hud-text-shadow', isDead ? 'invisible' : 'visible')}>
        <span className="font-tech font-bold text-[12px] tracking-[0.18em] text-gray-200">PLAYER_HP</span>
        <span className="font-header font-black text-[18px] leading-none tabular-nums" style={{ color: 'var(--hp-color)' }}>
          <span ref={hpTextRef}>100</span>
          <span className="text-gray-400 text-[13px] font-bold">{' / '}</span>
          <span ref={hpMaxTextRef} className="text-gray-100 text-[14px]">100</span>
        </span>
        <span ref={hpStatusRef} className="font-tech font-bold text-[12px] tracking-[0.16em]" style={{ color: 'var(--hp-color)' }}>
          STABLE
        </span>
      </div>
      <motion.div
        className={clsx('absolute inset-0 flex items-center justify-center gap-2.5 px-1.5 overflow-hidden border-2 border-[#FF3B30] bg-[#240805]', isDead ? 'visible' : 'invisible')}
        animate={isDead ? { boxShadow: ['0 0 6px rgba(255,59,48,0.45)', '0 0 22px rgba(255,59,48,0.95)', '0 0 6px rgba(255,59,48,0.45)'] } : { boxShadow: '0 0 0px rgba(255,59,48,0)' }}
        transition={isDead ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
      >
        <span className="relative font-tech font-black text-[13px] leading-none tracking-[0.1em] text-black bg-[#FF3B30] px-1.5 py-1 whitespace-nowrap">SIGNAL_LOST</span>
        <span className="relative font-tech font-bold text-[12px] tracking-[0.1em] text-white whitespace-nowrap">HOVER CORE TO REBOOT</span>
        {/* PLAYER_REBOOT progress */}
        <div ref={rebootBarRef} aria-hidden="true" className="absolute left-0 bottom-0 h-[3px] w-full origin-left bg-[#00F0FF] shadow-[0_0_6px_#00F0FF]" style={{ transform: 'scaleX(0)' }} />
      </motion.div>
    </div>
  );
});

VitalsReadout.displayName = 'VitalsReadout';
