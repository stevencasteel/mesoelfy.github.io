import { useCallback } from 'react';
import { clsx } from 'clsx';
import { motion, AnimatePresence } from 'framer-motion';
import { Orbit, Sparkles, Lock } from 'lucide-react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { UpgradePath } from '@/engine/types/game.types';
import { SpitterBadge } from './badges/SpitterBadge';
import { SnifferBadge } from './badges/SnifferBadge';

interface UpgradeTerminalProps {
  isPanelDead: boolean;
  onHoverCost: (cost: number | null) => void;
}

interface TacticalModuleConfig {
  path: Extract<UpgradePath, 'DAEMON_ORBITAL' | 'NOVA'>;
  name: string;
  fullName: string;
  subtitle: string;
  cost: number;
  icon: typeof Orbit;
  accentBorder: string;
  accentText: string;
  accentBgHover: string;
  accentGlow: string;
  focusRing: string;
  description: string;
}

const TACTICAL_MODULES: TacticalModuleConfig[] = [
  {
    path: 'DAEMON_ORBITAL',
    name: 'ORBITAL',
    fullName: 'ORBITAL DRONE',
    subtitle: 'WINGMAN',
    cost: 2,
    icon: Orbit,
    accentBorder: 'border-service-cyan/60',
    accentText: 'text-service-cyan',
    accentBgHover: 'hover:bg-service-cyan hover:text-black',
    accentGlow: 'shadow-[0_0_12px_rgba(0,240,255,0.25)] hover:shadow-[0_0_20px_rgba(0,240,255,0.55)]',
    focusRing: 'focus-visible:ring-service-cyan',
    description: 'Deploy autonomous orbital defense drone (Cost: 2 points)',
  },
  {
    path: 'NOVA',
    name: 'NOVA',
    fullName: 'NOVA BLAST',
    subtitle: '360° EMP',
    cost: 1,
    icon: Sparkles,
    accentBorder: 'border-[#FFD700]/65',
    accentText: 'text-[#FFD700]',
    accentBgHover: 'hover:bg-[#FFD700] hover:text-black',
    accentGlow: 'shadow-[0_0_12px_rgba(255,215,0,0.25)] hover:shadow-[0_0_20px_rgba(255,215,0,0.55)]',
    focusRing: 'focus-visible:ring-[#FFD700]',
    description: 'Unleash 360-degree prismatic Nova Blast (Cost: 1 point)',
  },
];

export const UpgradeTerminal = ({ isPanelDead, onHoverCost }: UpgradeTerminalProps) => {
  const upgradePoints = useGameStore((s) => s.upgradePoints);
  const selectUpgrade = useGameStore((s) => s.selectUpgrade);

  const handleModuleTrigger = useCallback(
    (mod: TacticalModuleConfig, e: React.MouseEvent<HTMLButtonElement>) => {
      if (isPanelDead || upgradePoints < mod.cost) {
        AudioSystem.playSound('ui_error', getPan(e));
        return;
      }
      AudioSystem.playClick(getPan(e));
      selectUpgrade(mod.path);
    },
    [isPanelDead, upgradePoints, selectUpgrade]
  );

  return (
    <div className="flex flex-col gap-3.5 pb-3">
      <AnimatePresence mode="wait">
        <motion.div
          key="badges"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-3.5"
        >
          <SpitterBadge isPanelDead={isPanelDead} onHoverCost={onHoverCost} />
          <SnifferBadge isPanelDead={isPanelDead} onHoverCost={onHoverCost} />

          {/* TACTICAL MODULES: Orbital Drone & Nova Blast */}
          <div
            className={clsx(
              'flex flex-col gap-2.5 transition-all duration-500',
              isPanelDead ? 'opacity-30 grayscale pointer-events-none' : 'opacity-100'
            )}
          >
            <div className="flex items-center justify-between pl-1 border-l-2 border-service-cyan">
              <h3 className="text-[15px] font-header font-black text-service-cyan tracking-widest uppercase ml-2">
                TACTICAL
              </h3>
              <Orbit size={14} className="text-service-cyan opacity-60" aria-hidden="true" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {TACTICAL_MODULES.map((mod) => {
                const Icon = mod.icon;
                const canAfford = upgradePoints >= mod.cost;
                const isDisabled = isPanelDead || !canAfford;

                return (
                  <button
                    key={mod.path}
                    type="button"
                    disabled={isDisabled}
                    aria-disabled={isDisabled}
                    aria-label={`${mod.fullName} — ${mod.description}`}
                    title={`${mod.fullName} (${mod.cost} ${mod.cost === 1 ? 'PT' : 'PTS'})`}
                    onClick={(e) => handleModuleTrigger(mod, e)}
                    onMouseEnter={(e) => {
                      if (!isPanelDead) {
                        onHoverCost(mod.cost);
                        if (canAfford) AudioSystem.playHover(getPan(e));
                      }
                    }}
                    onMouseLeave={() => onHoverCost(null)}
                    onFocus={() => {
                      if (!isPanelDead) onHoverCost(mod.cost);
                    }}
                    onBlur={() => onHoverCost(null)}
                    className={clsx(
                      'group relative flex items-center justify-between gap-1.5 px-2 py-1.5 border bg-black/55 rounded-sm transition-all duration-200 overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2',
                      mod.focusRing,
                      canAfford
                        ? clsx('cursor-pointer', mod.accentBorder, mod.accentText, mod.accentBgHover, mod.accentGlow)
                        : 'cursor-not-allowed border-white/15 text-gray-300 opacity-70 grayscale'
                    )}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 relative z-10">
                      <div className="shrink-0">
                        {canAfford ? (
                          <Icon size={14} strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <Lock size={12} className="opacity-70" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-col leading-tight">
                        <span className="text-[13px] font-header font-black tracking-wider whitespace-nowrap">
                          {mod.name}
                        </span>
                        <span className="text-[10px] font-tech font-bold tracking-wider opacity-85 group-hover:opacity-100 whitespace-nowrap">
                          {mod.subtitle}
                        </span>
                      </div>
                    </div>

                    <span
                      className={clsx(
                        'relative z-10 shrink-0 px-1.5 py-1 text-[11px] font-tech font-bold tabular-nums rounded-[2px] border leading-none whitespace-nowrap transition-colors duration-200',
                        canAfford
                          ? 'border-current/50 bg-black/50 group-hover:bg-black/20 group-hover:border-black/40'
                          : 'border-white/10 bg-black/40 text-gray-400'
                      )}
                    >
                      {mod.cost} {mod.cost === 1 ? 'PT' : 'PTS'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
};
