import { useGameStore } from '@/engine/state/game/useGameStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { Zap, Swords, Maximize, Crosshair } from 'lucide-react';
import { clsx } from 'clsx';
import { memo, useCallback } from 'react';
import { UpgradeButton } from '@/ui/kit/atoms/UpgradeButton';

interface SpitterBadgeProps {
  isPanelDead: boolean;
  onHoverCost: (cost: number | null) => void;
}

const StatRow = ({ 
    label, icon: Icon, level, max, path, canAfford, onUpgrade, onHoverCost, 
    color = "bg-primary-green", text = "text-primary-green-light",
    barMaxWidth = "max-w-[120px]" 
}: any) => (
    // Solid dark backing plate + text-shadow: the upgrade row survives bullets / glow passing over it
    <div className="flex h-10 w-full bg-[#020403]/[0.96] border border-white/15 relative group overflow-hidden">
        {/* Left: Injector Button */}
        <UpgradeButton 
            path={path}
            disabled={level >= max}
            canAfford={canAfford}
            onUpgrade={onUpgrade}
            onHoverCost={onHoverCost}
            colorClass={color}
            heightClass="h-full"
        />
        
        {/* Right: Data Display */}
        <div className="flex-1 flex items-center justify-between px-3 relative">
            {/* Label */}
            <div className="flex items-center gap-2 z-10 shrink-0">
                <Icon size={14} className={clsx(text, "opacity-90")} />
                <span className={clsx("text-[12px] font-tech font-bold tracking-[0.1em] meso-hud-text-shadow", text)}>
                    {label}
                </span>
            </div>

            {/* Diagonal Bar Graph */}
            <div className={clsx("flex gap-1 h-3 ml-3 flex-1 justify-end", barMaxWidth)}>
                {Array.from({ length: max }).map((_, i) => (
                    <div 
                        key={i} 
                        className={clsx(
                            "flex-1 h-full skew-x-[-20deg] transition-all duration-300", 
                            i < level 
                                ? clsx(color, "shadow-[0_0_8px_currentColor] opacity-100") 
                                : "bg-white/25"
                        )} 
                    />
                ))}
            </div>
        </div>
    </div>
);

export const SpitterBadge = memo(({ isPanelDead, onHoverCost }: SpitterBadgeProps) => {
  const spitter = useGameStore((s) => s.spitter);
  const upgradePoints = useGameStore((s) => s.upgradePoints);
  const selectUpgrade = useGameStore((s) => s.selectUpgrade);

  const handleUpgrade = useCallback((path: any, e: React.MouseEvent) => {
    if (isPanelDead || upgradePoints <= 0) return;
    selectUpgrade(path);
    AudioSystem.playClick(getPan(e));
  }, [isPanelDead, upgradePoints, selectUpgrade]);

  const canAfford = upgradePoints > 0;

  return (
    // COMBAT-EXEMPT upgrade block (header + rows): sits above the combat scrim, fully readable
    <div data-combat-exempt="" className={clsx("relative flex flex-col gap-3 transition-opacity duration-500", isPanelDead ? "opacity-30 grayscale pointer-events-none" : "opacity-100")}>
        
        {/* Header */}
        <div className="flex items-center justify-between pl-1 pr-1.5 py-0.5 border-l-2 border-primary-green bg-gradient-to-r from-[#020403]/95 to-black/70">
            <h3 className="text-[15px] font-header font-black text-primary-green-light tracking-widest uppercase ml-2 meso-hud-text-shadow">
                SPITTER
            </h3>
            <Crosshair size={14} className="text-primary-green opacity-50" />
        </div>

        {/* Stats Grid */}
        <div className="flex flex-col gap-2">
            <StatRow 
                label="GIRTH" 
                icon={Maximize} 
                level={spitter.girthLevel} 
                max={10} 
                path="SPITTER_GIRTH" 
                canAfford={canAfford} 
                onUpgrade={handleUpgrade} 
                onHoverCost={onHoverCost}
                barMaxWidth="max-w-[200px]"
            />
            
            <div className="grid grid-cols-2 gap-2">
                <StatRow 
                    label="DAMAGE" 
                    icon={Swords} 
                    level={spitter.damageLevel} 
                    max={3} 
                    path="SPITTER_DAMAGE" 
                    canAfford={canAfford} 
                    onUpgrade={handleUpgrade} 
                    onHoverCost={onHoverCost}
                />
                <StatRow 
                    label="RATE" 
                    icon={Zap} 
                    level={spitter.rateLevel} 
                    max={3} 
                    path="SPITTER_RATE" 
                    canAfford={canAfford} 
                    onUpgrade={handleUpgrade} 
                    onHoverCost={onHoverCost}
                />
            </div>
        </div>
    </div>
  );
});
SpitterBadge.displayName = 'SpitterBadge';
