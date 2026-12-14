import { clsx } from 'clsx';
import { motion, AnimatePresence } from 'framer-motion';
import { useHeaderViewModel } from './header/useHeaderViewModel';
import { HeaderLogo } from './header/HeaderLogo';
import { HeaderRadar } from './header/HeaderRadar';
import { HeaderCombatHUD } from './header/HeaderCombatHUD';
import { HeaderControls } from './header/HeaderControls';
import { IntegrityBar } from './header/IntegrityBar';

export const Header = () => {
  const vm = useHeaderViewModel();
  const isOverdriveLive = vm.isOverdriveActive && !vm.isZenMode;

  return (
    <header
      className={clsx(
        "relative w-full h-12 bg-black/95 backdrop-blur-md flex items-center justify-between gap-2 px-4 z-[85] shrink-0 border-b",
        isOverdriveLive
          ? "border-[#FFD700]/70 shadow-[0_2px_20px_rgba(255,215,0,0.22),0_1px_12px_rgba(0,240,255,0.16)] transition-all duration-300"
          : clsx("border-white/5", vm.slowTransition)
      )}
    >
      {/* ELECTRIC OVERDRIVE BAR (Fades In Snappily) */}
      <AnimatePresence>
        {isOverdriveLive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="absolute inset-x-0 bottom-0 h-[2px] z-50 pointer-events-none"
            style={{
              background:
                "linear-gradient(90deg, transparent 0%, #00F0FF 20%, #FFD700 50%, #00F0FF 80%, transparent 100%)",
              boxShadow: "0 0 12px rgba(255, 215, 0, 0.75)",
            }}
          />
        )}
      </AnimatePresence>

      {/* PRISMATIC ZEN BAR (Fades In) */}
      <AnimatePresence>
        {vm.isZenMode && (
            <motion.div 
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 2.0, ease: "easeInOut" }}
              className="absolute inset-x-0 bottom-0 h-[2px] z-50 overflow-hidden pointer-events-none"
            >
                <motion.div 
                    className="w-full h-full bg-gradient-to-r from-red-500 via-green-500 to-blue-500"
                    animate={{ filter: ["hue-rotate(0deg)", "hue-rotate(360deg)"] }}
                    transition={{ duration: 5, repeat: Infinity, ease: "linear" }}
                />
            </motion.div>
        )}
      </AnimatePresence>

      <div className="flex items-center gap-4 shrink-0">
        <HeaderLogo {...vm} />
        {vm.mounted && <HeaderRadar {...vm} />}
      </div>

      {vm.mounted && !vm.isZenMode && (
        <HeaderCombatHUD
          isZenMode={vm.isZenMode}
          borderColor={vm.borderColor}
          slowTransition={vm.slowTransition}
        />
      )}
      
      <div className="shrink-0">
        <HeaderControls {...vm} />
      </div>
      <IntegrityBar {...vm} />
      
    </header>
  );
};
