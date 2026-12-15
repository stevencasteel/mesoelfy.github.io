import { useGameStore } from '@/engine/state/game/useGameStore';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import { VitalsRing, VitalsReadout } from '@/ui/kit/atoms/VitalsRing';
import { UpgradeTerminal } from './UpgradeTerminal';
import { RepairButton, PurgeButton } from './SystemOps';
import { IdentityFooter } from './IdentityFooter';
import { useState, useCallback, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useMotionValue, useTransform, animate } from 'framer-motion';
import { PALETTE } from '@/engine/config/Palette';
import { Cpu } from 'lucide-react';

const PointCounter = ({ value, isActive }: { value: number, isActive: boolean }) => {
    const count = useMotionValue(value);
    const rounded = useTransform(count, latest => Math.round(latest).toString().padStart(2, '0'));
    const [flash, setFlash] = useState<'none'|'up'|'down'>('none');
    const prev = useRef(value);

    useEffect(() => {
        if (value !== prev.current) {
            const dir = value > prev.current ? 'up' : 'down';
            setFlash(dir);
            const controls = animate(count, value, { duration: 0.3, ease: "circOut" });
            const t = setTimeout(() => setFlash('none'), 300);
            prev.current = value;
            return () => { controls.stop(); clearTimeout(t); };
        }
    }, [value, count]);

    const colors = {
        none: isActive ? PALETTE.GREEN.PRIMARY : '#C3CAD4',
        up: '#7FF65F', 
        down: '#FF3B30'
    };

    return (
        <motion.span 
            className="font-header font-black text-2xl tabular-nums block relative z-10" 
            animate={{ 
                color: colors[flash],
                scale: flash !== 'none' ? 1.1 : 1,
                textShadow: flash === 'up' ? `0 0 10px rgba(127, 246, 95, 0.4)` : (flash === 'down' ? "0 0 15px #FF3B30" : "0 0 0px transparent")
            }}
            transition={{ type: "spring", stiffness: 400, damping: 20 }}
        >
            {rounded}
        </motion.span>
    );
};

export const IdentityHUD = () => {
  const [isPlayerDead, setIsPlayerDead] = useState(false);

  useGameStream('PLAYER_HEALTH', (hp) => {
    const dead = hp <= 0;
    setIsPlayerDead((prev) => (prev === dead ? prev : dead));
  });

  const panel = useGameStore(s => s.panels[PanelId.IDENTITY]);
  const isPanelDead = panel ? panel.isDestroyed : false;
  
  const upgradePoints = useGameStore(s => s.upgradePoints);
  const hasPoints = upgradePoints > 0;
  const [hoverCost, setHoverCost] = useState<number | null>(null);

  const handleCostHover = useCallback((cost: number | null) => {
      setHoverCost(cost);
  }, []);

  return (
    <div className={clsx("flex flex-col h-full w-full relative overflow-hidden", isPanelDead ? 'grayscale opacity-50 pointer-events-none' : '')}>
      
      {/* HEADER: Points Display (single compact row). COMBAT-EXEMPT key readout (available points):
          above the combat scrim on its own solid plate. */}
      <div className="flex-none px-5 pt-3 pb-3 border-b border-primary-green/10 bg-black/20">
          <div
            data-combat-exempt=""
            className={clsx("flex h-11 w-full bg-[#020403]/[0.96] border relative group overflow-hidden transition-colors duration-300 meso-hud-text-shadow shadow-[0_0_0_1px_rgba(0,0,0,0.85)]", hasPoints ? "border-primary-green/60" : "border-white/20")}
          >
              {/* Left Indicator */}
              <div className={clsx("w-10 h-full flex items-center justify-center border-r transition-colors duration-300", hasPoints ? "bg-primary-green/15 border-primary-green/30" : "bg-white/5 border-white/10")}>
                  <Cpu size={16} className={clsx("transition-colors duration-300", hasPoints ? "text-primary-green-light" : "text-gray-400")} />
              </div>

              {/* Labels */}
              <div className="flex-1 flex flex-col justify-center px-3 leading-none gap-1 min-w-0">
                  <span className={clsx("text-[13px] font-header font-black tracking-[0.16em] uppercase transition-colors duration-300", hasPoints ? "text-primary-green-light" : "text-gray-300")}>
                      SYSTEM_RESOURCES
                  </span>
                  <span className={clsx("text-[11px] font-tech font-bold tracking-[0.16em] transition-colors duration-300", hasPoints ? "text-primary-green-light/90" : "text-gray-400")}>
                      {hasPoints ? 'UPGRADE_PTS READY' : 'AVAILABLE_PTS'}
                  </span>
              </div>

              <div className="flex items-center gap-3 relative pr-4">
                  {/* Cost Indicator */}
                  <AnimatePresence>
                      {hoverCost !== null && hasPoints && (
                          <motion.span 
                              initial={{ opacity: 0, x: 10 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 5 }}
                              className="text-lg font-header font-black text-[#FF3B30] drop-shadow-[0_0_5px_#FF3B30] absolute right-full mr-3"
                          >
                              -{hoverCost}
                          </motion.span>
                      )}
                  </AnimatePresence>
                  
                  <div className={clsx("transition-opacity duration-500", hasPoints ? "opacity-100" : "opacity-90")}>
                      <PointCounter value={upgradePoints} isActive={hasPoints} />
                  </div>
              </div>
              
              {/* Decorative Diagonal Lines */}
              <div className={clsx("absolute right-0 top-0 bottom-0 w-12 flex justify-end pointer-events-none transition-opacity duration-500", hasPoints ? "opacity-10" : "opacity-0")}>
                   <div className="w-full h-full" style={{ backgroundImage: `repeating-linear-gradient(-45deg, transparent, transparent 2px, ${PALETTE.GREEN.PRIMARY} 2px, ${PALETTE.GREEN.PRIMARY} 3px)` }} />
              </div>
          </div>
      </div>

      {/* TOP SECTION: Vitals & Ops */}
      <div className="flex-none flex flex-col gap-2.5 px-4 md:px-5 pt-3.5 pb-3 border-b border-primary-green/10 w-full overflow-visible">
          <div className="flex items-center justify-center gap-2 md:gap-8 w-full">
              <RepairButton isPanelDead={isPanelDead} onHoverCost={handleCostHover} />
              <VitalsRing isDead={isPlayerDead} />
              <PurgeButton isPanelDead={isPanelDead} onHoverCost={handleCostHover} />
          </div>
          <VitalsReadout />
      </div>

      {/* BOTTOM SECTION: Upgrade Badges */}
      <div className="flex-1 min-h-0 w-full px-4 overflow-y-auto scrollbar-hide relative pt-3.5 pb-1">
         <div className={isPlayerDead ? "opacity-50 pointer-events-none" : ""}>
             <UpgradeTerminal isPanelDead={isPanelDead} onHoverCost={handleCostHover} />
         </div>
      </div>
      
      <IdentityFooter isPanelDead={isPanelDead} />
    </div>
  );
};
