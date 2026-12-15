import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';

interface IdentityFooterProps {
  isPanelDead: boolean;
}

export const IdentityFooter = ({ isPanelDead }: IdentityFooterProps) => {
  const openModal = useStore((s) => s.openModal);

  const handleClick = (modal: 'about' | 'contact', e: React.MouseEvent) => {
      if (isPanelDead) return;
      AudioSystem.playClick(getPan(e));
      openModal(modal);
  };

  return (
    // COMBAT-EXEMPT (part of the IDENTITY_CORE console): solid plates, fully readable above the scrim
    <div data-combat-exempt="" className="relative flex-none grid grid-cols-2 gap-px bg-primary-green-dim/20 border-t border-primary-green-dim/30 mt-auto">
      <button 
        onClick={(e) => handleClick('about', e)} 
        onMouseEnter={(e) => !isPanelDead && AudioSystem.playHover(getPan(e))}
        className="py-2.5 bg-[#020403]/[0.96] hover:bg-primary-green hover:text-black text-primary-green-light text-[12px] font-black font-header uppercase transition-colors tracking-widest"
      >
        About_Me
      </button>
      <button 
        onClick={(e) => handleClick('contact', e)} 
        onMouseEnter={(e) => !isPanelDead && AudioSystem.playHover(getPan(e))}
        className="py-2.5 bg-[#020403]/[0.96] hover:bg-white hover:text-black text-gray-100 text-[12px] font-black font-header uppercase transition-colors tracking-widest"
      >
        Contact_Link
      </button>
    </div>
  );
};
