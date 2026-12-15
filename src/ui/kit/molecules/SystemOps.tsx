import { useGameStore } from '@/engine/state/game/useGameStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { Bomb, Wrench } from 'lucide-react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';

interface OpButtonProps {
  isPanelDead: boolean;
  onHoverCost: (cost: number | null) => void;
}

const OPS_COST = 2;

const OpButton = ({ isPanelDead, type, onHoverCost }: { isPanelDead: boolean, type: 'RESTORE' | 'PURGE', onHoverCost: (n: number | null) => void }) => {
  const upgradePoints = useGameStore(s => s.upgradePoints);
  const selectUpgrade = useGameStore(s => s.selectUpgrade);

  const canAfford = upgradePoints >= OPS_COST;

  const handleUpgrade = (e: React.MouseEvent) => {
      if (!canAfford) {
          AudioSystem.playSound('ui_error');
          return;
      } 
      AudioSystem.playClick(getPan(e));
      selectUpgrade(type);
  };

  const isPurge = type === 'PURGE';
  const label = isPurge ? 'PURGE' : 'REPAIR';
  const Icon = isPurge ? Bomb : Wrench;

  // Round 4 grammar: PURGE = red (destructive), REPAIR = restore green. No yellow (mitosis only).
  const borderColor = canAfford 
    ? (isPurge ? 'border-[#FF3B30]' : 'border-[#7FF65F]') 
    : 'border-white/15';
  
  const shadowClass = canAfford 
    ? (isPurge ? "shadow-[0_0_20px_#FF3B30] hover:shadow-[0_0_40px_#FF3B30]" : "shadow-[0_0_18px_rgba(127,246,95,0.75)] hover:shadow-[0_0_36px_#7FF65F]")
    : "shadow-none";
    
  const textInner = canAfford 
    ? (isPurge ? 'text-[#FF3B30]' : 'text-[#9DFF7E]')
    : 'text-gray-300';
  
  const groupHoverBg = canAfford 
    ? (isPurge ? 'group-hover/opbtn:bg-[#FF3B30]' : 'group-hover/opbtn:bg-[#7FF65F]') 
    : '';
    
  const groupHoverText = canAfford ? 'group-hover/opbtn:text-black' : '';
  const stripeColor = canAfford ? (isPurge ? '#FF3B30' : '#7FF65F') : 'transparent';

  return (
    <button
        onClick={handleUpgrade}
        onMouseEnter={(e) => {
            if (!isPanelDead) {
                if (canAfford) {
                    AudioSystem.playHover(getPan(e));
                    onHoverCost(OPS_COST);
                }
            }
        }}
        onMouseLeave={() => onHoverCost(null)}
        disabled={!canAfford} // FIX: Proper A11y disabled attribute
        aria-disabled={!canAfford}
        // COMBAT-EXEMPT upgrade control: above the combat scrim on a solid plate. No backdrop blur
        // (backdrop-filter would make every exempt button its own expensive compositing layer).
        data-combat-exempt=""
        className={clsx(
            "group/opbtn relative p-1 border bg-[#020403]/[0.96] overflow-hidden transition-all duration-300 rounded-sm shrink-0",
            "w-24 h-auto aspect-square max-w-[22%]", 
            borderColor,
            shadowClass,
            !canAfford && "cursor-not-allowed opacity-75 grayscale"
        )}
        title={`${label} (${OPS_COST} PTS)`}
    >
        {canAfford && (
            <div 
                className="absolute inset-0 opacity-20 pointer-events-none" 
                style={{ backgroundImage: `repeating-linear-gradient(45deg, ${stripeColor} 0, ${stripeColor} 5px, transparent 5px, transparent 10px)` }} 
            />
        )}
        
        <div className={clsx(
            "relative w-full h-full border flex flex-col items-center justify-center gap-1 bg-black transition-colors duration-300",
            canAfford ? (isPurge ? "border-[#FF3B30]/50" : "border-[#7FF65F]/50") : "border-white/10",
            textInner,
            groupHoverBg,
            groupHoverText
        )}>
            <motion.div 
                animate={canAfford && !isPanelDead
                    ? (isPurge ? { rotate: [0, -10, 10, 0] } : { rotate: [0, -15, 15, 0] })
                    : {}
                } 
                transition={{ repeat: Infinity, duration: isPurge ? 0.3 : 2.0, repeatDelay: isPurge ? 2 : 0.5, ease: "easeInOut" }} 
            >
                <Icon className="w-8 h-8" strokeWidth={2} />
            </motion.div>
            
            <div className="flex flex-col leading-none items-center w-full">
                <span className="text-[12px] font-black font-header tracking-wider truncate max-w-full text-center">
                    {label}
                </span>
            </div>
        </div>
    </button>
  );
};

export const RepairButton = ({ isPanelDead, onHoverCost }: OpButtonProps) => <OpButton isPanelDead={isPanelDead} onHoverCost={onHoverCost} type="RESTORE" />;
export const PurgeButton = ({ isPanelDead, onHoverCost }: OpButtonProps) => <OpButton isPanelDead={isPanelDead} onHoverCost={onHoverCost} type="PURGE" />;
