import { clsx } from 'clsx';
import { motion, AnimatePresence } from 'framer-motion';

const barVariants = {
  idle: { filter: "none", transition: { duration: 0.2 } },
  heartbeat: {
    filter: ["brightness(1) drop-shadow(0 0 0px #FF003C)", "brightness(2) drop-shadow(0 0 10px #FF003C)", "brightness(1) drop-shadow(0 0 0px #FF003C)"],
    transition: { duration: 0.8, times: [0, 0.04, 1], ease: "easeOut" }
  }
};

/**
 * Thin OS integrity bar along the bottom edge of the header. The numeric OS_INTEGRITY readout
 * lives in the header stat block (HeaderRadar) so it never spills over the stage band.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const IntegrityBar = ({ isGameOver, isZenMode, barRef, isCritical, isWarning, heartbeatControls }: any) => {
    return (
        <AnimatePresence>
            {!isGameOver && !isZenMode && (
                <motion.div
                    key="standard-health-bar" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.0 }}
                    className="absolute bottom-[-1px] left-0 right-0 h-[2px] bg-gray-900"
                >
                <div ref={barRef} className="h-full w-full transition-[width] duration-100 ease-linear">
                    <motion.div
                        key={isCritical ? "critical-bar" : "normal-bar"}
                        animate={isCritical ? heartbeatControls : "idle"} variants={barVariants}
                        className={clsx("w-full h-full shadow-[0_0_10px_currentColor]", isCritical ? "bg-critical-red" : isWarning ? "bg-alert-yellow" : "bg-primary-green")}
                    />
                </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};
