import { clsx } from 'clsx';
import { ChevronUp, Lock, Check } from 'lucide-react';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { memo } from 'react';
import { motion } from 'framer-motion';

const HOVER_BG_CLASSES: Record<string, string> = {
  'bg-primary-green': 'hover:bg-primary-green',
  'bg-latent-purple': 'hover:bg-latent-purple',
  'bg-alert-yellow': 'hover:bg-alert-yellow',
  'bg-critical-red': 'hover:bg-critical-red',
  'bg-service-cyan': 'hover:bg-service-cyan',
  'bg-service-pink': 'hover:bg-service-pink',
};

const TEXT_CLASSES: Record<string, string> = {
  'bg-primary-green': 'text-primary-green',
  'bg-latent-purple': 'text-latent-purple-light',
  'bg-alert-yellow': 'text-alert-yellow',
  'bg-critical-red': 'text-critical-red',
  'bg-service-cyan': 'text-service-cyan',
  'bg-service-pink': 'text-service-pink',
};

interface Props {
  path: string;
  disabled: boolean;
  canAfford: boolean;
  onUpgrade: (path: string, e: React.MouseEvent) => void;
  onHoverCost: (cost: number | null) => void;
  colorClass?: string;
  heightClass?: string;
}

export const UpgradeButton = memo(({
  path,
  disabled,
  canAfford,
  onUpgrade,
  onHoverCost,
  colorClass = 'bg-primary-green',
  heightClass = 'h-12',
}: Props) => {
  const textClass = TEXT_CLASSES[colorClass] ?? 'text-primary-green';
  const hoverBgClass = HOVER_BG_CLASSES[colorClass] ?? 'hover:bg-primary-green';
  const readablePath = path.replace(/_/g, ' ').toLowerCase();

  return (
    <button
      type="button"
      aria-label={disabled ? `${readablePath} maxed out` : `Upgrade ${readablePath}`}
      onClick={(e) => {
        if (!disabled && canAfford) onUpgrade(path, e);
        else if (!canAfford && !disabled) AudioSystem.playSound('ui_error');
      }}
      onMouseEnter={() => {
        if (!disabled) {
          onHoverCost(1);
          if (canAfford) AudioSystem.playHover();
        }
      }}
      onMouseLeave={() => onHoverCost(null)}
      disabled={disabled}
      className={clsx(
        "group/btn relative w-8 flex flex-col items-center justify-center border-r transition-all duration-300 overflow-hidden shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-green",
        heightClass,
        disabled
          ? "border-white/5 cursor-default bg-white/5"
          : canAfford
            ? clsx("cursor-pointer border-white/10 hover:text-black", hoverBgClass)
            : "cursor-not-allowed border-critical-red/30 bg-critical-red/5 text-critical-red/60"
      )}
    >
      {/* Background Slide Effect */}
      {!disabled && canAfford && (
        <div
          className={clsx(
            "absolute inset-0 translate-y-full group-hover/btn:translate-y-0 transition-transform duration-200 ease-out",
            colorClass
          )}
        />
      )}

      {/* Icon Layer */}
      <div className="relative z-10">
        {disabled ? (
          <Check size={14} className={textClass} />
        ) : !canAfford ? (
          <Lock size={12} />
        ) : (
          <motion.div
            whileHover={{ y: -2 }}
            transition={{ repeat: Infinity, duration: 0.5, repeatType: 'reverse' }}
          >
            <ChevronUp size={18} strokeWidth={3} className={clsx("transition-colors duration-200 group-hover/btn:text-black", textClass)} />
          </motion.div>
        )}
      </div>

      {/* Scanline Overlay (Aesthetic) */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(0,0,0,0)_50%,rgba(0,0,0,0.2)_50%)] bg-[length:100%_4px] pointer-events-none opacity-50" />
    </button>
  );
});

UpgradeButton.displayName = 'UpgradeButton';
