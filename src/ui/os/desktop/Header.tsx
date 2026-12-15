import { clsx } from 'clsx';
import { motion, AnimatePresence } from 'framer-motion';
import { useHeaderViewModel } from './header/useHeaderViewModel';
import { HeaderLogo } from './header/HeaderLogo';
import { HeaderRadar } from './header/HeaderRadar';
import { HeaderCombatHUD } from './header/HeaderCombatHUD';
import { HeaderControls } from './header/HeaderControls';
import { IntegrityBar } from './header/IntegrityBar';
import { ScenarioBanner, STAGE_BAND_HEIGHT } from '@/ui/os/overlays/ScenarioBanner';

/** Header row (48px) + docked stage band. page.tsx reserves this height when scaling the dashboard. */
export const HEADER_ROW_HEIGHT = 48;
export const HEADER_TOTAL_HEIGHT = HEADER_ROW_HEIGHT + STAGE_BAND_HEIGHT;

export const Header = () => {
  const vm = useHeaderViewModel();
  const isOverdriveLive = vm.isOverdriveActive && !vm.isZenMode;

  return (
    <div className="relative w-full shrink-0 z-[85] flex flex-col">
      <header
        className={clsx(
          "meso-os-header relative w-full h-12 bg-black/95 backdrop-blur-md flex items-center justify-between gap-2 px-4 shrink-0 border-b",
          isOverdriveLive
            ? "border-[#00F0FF]/70 shadow-[0_2px_20px_rgba(0,240,255,0.22),0_1px_12px_rgba(255,255,255,0.16)] transition-all duration-300"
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
                  "linear-gradient(90deg, transparent 0%, #00F0FF 20%, #FFFFFF 50%, #00F0FF 80%, transparent 100%)",
                boxShadow: "0 0 12px rgba(0, 240, 255, 0.75)",
              }}
            />
          )}
        </AnimatePresence>

        {/* BOSS PHASE III: molten meltdown underline (CSS-gated on <html data-meso-boss-phase="3">) */}
        {!isOverdriveLive && !vm.isZenMode && (
          <div
            aria-hidden="true"
            className="meso-meltdown-bar absolute inset-x-0 bottom-0 h-[2px] z-50 pointer-events-none meso-meltdown-pulse"
            style={{
              background: "linear-gradient(90deg, transparent 0%, #C8102E 14%, #FF3B30 38%, #FFE7E4 50%, #FF3B30 62%, #C8102E 86%, transparent 100%)",
              boxShadow: "0 0 14px rgba(255, 59, 48, 0.85), 0 2px 22px rgba(255, 59, 48, 0.35)",
            }}
          />
        )}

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

      {/* DOCKED STAGE BAND: reserved strip, never overlaps panel title bars */}
      {vm.mounted ? <ScenarioBanner /> : <div aria-hidden="true" style={{ height: STAGE_BAND_HEIGHT }} />}

      {/* GLOBAL DANGER ALARM: red flicker across header + band while OS integrity < 50% */}
      {vm.dangerLevel > 0 && (
        <div
          aria-hidden="true"
          className={clsx(
            "absolute inset-0 pointer-events-none z-[60]",
            vm.dangerLevel >= 2 ? "meso-alarm-flicker-fast" : "meso-alarm-flicker"
          )}
          style={{
            background:
              vm.dangerLevel >= 2
                ? "linear-gradient(180deg, rgba(255,59,48,0.30) 0%, rgba(255,59,48,0.12) 60%, rgba(255,59,48,0.34) 100%)"
                : "linear-gradient(180deg, rgba(255,59,48,0.18) 0%, rgba(255,59,48,0.05) 60%, rgba(255,59,48,0.2) 100%)",
            boxShadow:
              vm.dangerLevel >= 2
                ? "inset 0 -2px 0 rgba(255,59,48,0.95), 0 6px 24px rgba(255,59,48,0.45)"
                : "inset 0 -2px 0 rgba(255,59,48,0.7), 0 4px 16px rgba(255,59,48,0.25)",
          }}
        />
      )}
    </div>
  );
};
