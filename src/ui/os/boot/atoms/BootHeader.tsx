import { motion } from 'framer-motion';

interface BootHeaderProps {
  step: number;
}

export const BootHeader = ({ step }: BootHeaderProps) => {
  const isUnsafe = step === 3;
  const isBypass = step === 4;
  const isDecrypted = step === 5;
  const isCaution = step >= 6;

  let color = "text-primary-green-light";
  let statusText = "ESTABLISHING...";
  
  let bgClass = "bg-primary-green/5 border-primary-green/20";
  
  if (isUnsafe) {
      color = "text-[#FF3B30]";
      statusText = "SIGNAL_CORRUPTED";
      bgClass = "bg-[#FF3B30]/10 border-[#FF3B30]/30";
  } else if (isBypass) {
      color = "text-[#FF9F1A]";
      statusText = "INJECTING_PAYLOAD";
      bgClass = "bg-[#FF9F1A]/10 border-[#FF9F1A]/30";
  } else if (isDecrypted) {
      color = "text-primary-green";
      statusText = "UPLINK_STABLE";
      bgClass = "bg-primary-green/10 border-primary-green/30";
  } else if (isCaution) {
      // Round 4 grammar: caution = white (+ red ⚠), never yellow
      color = "text-white";
      statusText = "CAUTION_ADVISED";
      bgClass = "bg-white/[0.06] border-white/25";
  } else if (step >= 1) {
      statusText = "HANDSHAKING...";
  }

  // FIXED: Removed 'mb-2' to allow body content to sit flush against the header border
  return (
    <div className={`flex shrink-0 items-center justify-between border-b px-4 py-2.5 select-none relative z-20 transition-all duration-300 ${bgClass}`}>
      <div className="flex flex-col leading-none gap-1.5 mt-0.5">
          <span className={`text-[13px] font-tech tracking-[0.22em] uppercase ${color} transition-colors duration-300 font-bold`}>
            BOOT_LOADER.SYS
          </span>
          <span className="text-[11px] text-gray-400 font-tech tracking-[0.16em]">{statusText}</span>
      </div>
      
      <div className="flex gap-1 items-end h-4">
        {[0, 1, 2, 3].map(i => {
           let barClass = "bg-primary-green";
           if (isUnsafe) barClass = "bg-[#FF3B30]";
           else if (isBypass) barClass = "bg-[#FF9F1A]";
           else if (isCaution) barClass = "bg-[#F2F5F2]";

           const isPulseActive = isDecrypted || isCaution; 
           const pulseHex = isCaution ? "#F2F5F2" : "#78F654";

           let animate = {};
           let transition = {};
           let initialHeight = "0.125rem"; 

           if (isPulseActive) {
               initialHeight = "0.5rem";
               animate = {
                   height: ["0.25rem", "0.75rem", "0.25rem"],
                   opacity: [0.5, 1.0, 0.5],
                   backgroundColor: pulseHex,
                   boxShadow: [`0 0 0px ${pulseHex}`, `0 0 4px ${pulseHex}`, `0 0 0px ${pulseHex}`]
               };
               transition = {
                   duration: 1.2,
                   repeat: Infinity,
                   ease: "easeInOut",
                   delay: i * 0.15 
               };
           } else if (isUnsafe) {
               initialHeight = "0.25rem";
               animate = {
                   height: ["0.25rem", "0.75rem", "0.25rem"], 
                   opacity: [0.5, 1.0, 0.5]
               };
               transition = {
                   duration: 1.5, 
                   repeat: Infinity,
                   ease: "easeInOut"
               };
           } else if (isBypass) {
               const isEven = i % 2 === 0;
               initialHeight = isEven ? "0.75rem" : "0.5rem";
               animate = {
                   height: isEven ? ["0.75rem", "0.5rem"] : ["0.5rem", "0.75rem"],
                   opacity: [0.7, 1.0]
               };
               transition = {
                   duration: 0.8,
                   repeat: Infinity,
                   repeatType: "reverse",
                   ease: "easeInOut"
               };
           } else {
               const isActive = step >= i; 
               if (isActive) {
                   initialHeight = "0.5rem";
                   animate = { opacity: [0.5, 1.0, 0.5] }; 
                   transition = { duration: 2.0, repeat: Infinity, ease: "easeInOut" };
               } else {
                   initialHeight = "0.125rem";
                   animate = { opacity: 0.2 }; 
               }
           }

           return (
               <motion.div 
                 key={i} 
                 className={`w-1.5 rounded-sm ${barClass}`}
                 initial={{ height: initialHeight }}
                 animate={animate}
                 transition={transition}
               />
           );
        })}
      </div>
    </div>
  );
};
