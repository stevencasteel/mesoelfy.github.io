import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { Speaker, Crosshair, ScanEye, FlaskConical } from 'lucide-react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';

export type SandboxView = 'lab' | 'audio' | 'arena' | 'gallery';

interface NavItemProps {
  id: SandboxView;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  isActive: boolean;
  onSelect: (view: SandboxView) => void;
}

const NavItem = ({ id, label, icon: Icon, isActive, onSelect }: NavItemProps) => (
  <button
    type="button"
    onClick={() => onSelect(id)}
    onMouseEnter={() => !isActive && AudioSystem.playHover()}
    className={clsx(
      "relative flex items-center gap-3 px-6 py-3 transition-all duration-300 group overflow-hidden border-t border-x rounded-t-md mx-1 mb-[-1px]",
      isActive
        ? "border-service-cyan/50 text-black z-10"
        : "border-transparent text-service-cyan/60 hover:text-service-cyan hover:bg-service-cyan/5"
    )}
  >
    {isActive && (
      <motion.div
        layoutId="holo-nav-bg"
        className="absolute inset-0 bg-service-cyan shadow-[0_0_20px_rgba(0,240,255,0.4)]"
        initial={false}
        transition={{ type: "spring", bounce: 0.15, duration: 0.5 }}
      />
    )}

    {!isActive && (
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-service-cyan/10 to-transparent translate-y-[-100%] group-hover:translate-y-[100%] transition-transform duration-500" />
    )}

    <Icon size={16} className="relative z-10" strokeWidth={isActive ? 2.5 : 1.5} />
    <span className="font-header font-bold text-xs tracking-widest relative z-10">
      {label}
    </span>
  </button>
);

export const HoloNav = () => {
  const sandboxView = useStore((s) => s.sandboxView);
  const setSandboxView = useStore((s) => s.setSandboxView);

  const handleNav = (view: SandboxView) => {
    if (sandboxView === view) return;
    setSandboxView(view);
    AudioSystem.playSound('ui_click');
  };

  return (
    <div className="flex h-full items-end pt-2">
      <NavItem id="lab" label="VISUAL_LAB" icon={FlaskConical} isActive={sandboxView === 'lab'} onSelect={handleNav} />
      <NavItem id="audio" label="AUDIO_MATRIX" icon={Speaker} isActive={sandboxView === 'audio'} onSelect={handleNav} />
      <NavItem id="arena" label="COMBAT_SIM" icon={Crosshair} isActive={sandboxView === 'arena'} onSelect={handleNav} />
      <NavItem id="gallery" label="MODEL_INSPECTOR" icon={ScanEye} isActive={sandboxView === 'gallery'} onSelect={handleNav} />
    </div>
  );
};
