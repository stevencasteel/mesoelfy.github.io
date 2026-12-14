import { ModalContainer } from '@/ui/os/overlays/ModalContainer';
import { CryptoTipJar } from './CryptoTipJar';
import { CryptoGuide } from './CryptoGuide';
import { ENSGuide } from './ENSGuide';
import { Coffee, Heart, HelpCircle, ChevronDown, ChevronUp, Globe } from 'lucide-react';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import identity from '@/engine/config/static/identity.json';
import { useState } from 'react';
import { clsx } from 'clsx';

export const DonationModal = () => {
  const kofiUrl = identity.crypto.kofi_url;
  const [activeGuide, setActiveGuide] = useState<'NONE' | 'CRYPTO' | 'ENS'>('NONE');

  const toggleGuide = (guide: 'CRYPTO' | 'ENS') => {
      if (activeGuide === guide) setActiveGuide('NONE');
      else setActiveGuide(guide);
      AudioSystem.playClick();
  };

  return (
    <ModalContainer 
        title="SUPPORT_PROTOCOLS // TIP_JAR" 
        type="donate" 
        widthClass="max-w-[1400px]"
    >
      <div className="w-full h-full flex flex-col p-6 md:p-10 overflow-y-auto scrollbar-thin scrollbar-thumb-primary-green/20">
        
        {/* HEADER */}
        <div className="text-center space-y-4 md:space-y-6 mb-8 md:mb-12 shrink-0">
            <h2 className="text-2xl sm:text-4xl md:text-6xl font-header font-black text-white tracking-widest drop-shadow-[0_0_25px_rgba(255,255,255,0.1)]">
                FUEL THE LATENT SPACE
            </h2>
            <p className="text-base md:text-2xl font-mono text-primary-green-dim max-w-4xl mx-auto leading-relaxed">
                Contributions keep the servers running and the green flame burning. 
            </p>
        </div>

        {/* PRIMARY ACTIONS - VERTICAL STACK */}
        <div className="flex flex-col gap-6 md:gap-10 mb-8 md:mb-12 shrink-0">
            
            {/* 1. KO-FI BUTTON */}
            <a 
                href={kofiUrl} 
                target="_blank" 
                rel="noopener noreferrer"
                onClick={() => AudioSystem.playSound('ui_click')}
                onMouseEnter={() => AudioSystem.playHover()}
                className="group relative w-full min-h-[140px] md:min-h-[200px] flex flex-col sm:flex-row items-center bg-[#131415] border-2 border-white/10 hover:border-[#FF5E5B] overflow-hidden transition-all shadow-xl hover:shadow-[0_0_40px_rgba(255,94,91,0.15)] rounded-sm"
            >
                <div className="absolute inset-0 bg-[#FF5E5B] opacity-0 group-hover:opacity-5 transition-opacity" />
                
                {/* ICON COLUMN */}
                <div className="w-full sm:w-36 md:w-48 py-6 sm:py-0 sm:h-full flex items-center justify-center bg-black/30 border-b-2 sm:border-b-0 sm:border-r-2 border-white/5 group-hover:border-[#FF5E5B]/30 transition-colors shrink-0">
                    <Coffee size={56} className="text-[#FF5E5B] group-hover:scale-110 transition-transform duration-300 md:w-20 md:h-20" />
                </div>
                
                {/* TEXT COLUMN */}
                <div className="flex-1 px-6 md:px-12 py-6 md:py-8 flex flex-col justify-center text-center sm:text-left">
                    <h3 className="text-xl sm:text-2xl md:text-4xl font-bold text-white group-hover:text-[#FF5E5B] transition-colors tracking-wider mb-2 md:mb-3">
                        KO-FI // FIAT_UPLINK
                    </h3>
                    <p className="text-sm sm:text-base md:text-xl text-gray-400 font-mono group-hover:text-gray-300">
                        Standard credit/debit donation via PayPal or Stripe.
                    </p>
                </div>

                {/* FLAVOR ICON */}
                <div className="hidden sm:block absolute top-6 right-6 opacity-20 group-hover:opacity-100 transition-opacity">
                    <Heart size={32} className="text-[#FF5E5B]" />
                </div>
            </a>

            {/* 2. CRYPTO JAR */}
            <CryptoTipJar />
        </div>

        {/* 3. GUIDES NAVIGATION */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-8 shrink-0">
            {/* GUIDE 1 TOGGLE */}
            <button 
                type="button"
                aria-expanded={activeGuide === 'CRYPTO'}
                onClick={() => toggleGuide('CRYPTO')}
                className={clsx(
                    "flex items-center justify-between p-6 md:p-10 border-2 transition-all text-left rounded-sm group",
                    activeGuide === 'CRYPTO'
                        ? "bg-primary-green/10 border-primary-green text-primary-green shadow-[0_0_20px_rgba(120,246,84,0.1)]"
                        : "bg-black/40 border-white/10 text-gray-400 hover:text-white hover:bg-white/5 hover:border-white/30"
                )}
            >
                <div className="flex items-center gap-4 md:gap-8 min-w-0">
                    <div className={clsx("p-3 md:p-5 rounded-full shrink-0", activeGuide === 'CRYPTO' ? "bg-primary-green/20" : "bg-white/5")}>
                        <HelpCircle size={28} className="md:w-12 md:h-12" />
                    </div>
                    <div className="flex flex-col gap-1 md:gap-3 min-w-0">
                        <span className="text-lg sm:text-2xl md:text-3xl font-bold tracking-wider truncate">NEW_TO_CRYPTO?</span>
                        <span className="text-xs md:text-lg opacity-80 font-mono uppercase tracking-widest">Setup Guide</span>
                    </div>
                </div>
                {activeGuide === 'CRYPTO' ? <ChevronUp size={24} className="shrink-0" /> : <ChevronDown size={24} className="shrink-0" />}
            </button>

            {/* GUIDE 2 TOGGLE */}
            <button 
                type="button"
                aria-expanded={activeGuide === 'ENS'}
                onClick={() => toggleGuide('ENS')}
                className={clsx(
                    "flex items-center justify-between p-6 md:p-10 border-2 transition-all text-left rounded-sm group",
                    activeGuide === 'ENS'
                        ? "bg-latent-purple/10 border-latent-purple text-latent-purple-light shadow-[0_0_20px_rgba(158,78,165,0.1)]"
                        : "bg-black/40 border-white/10 text-gray-400 hover:text-white hover:bg-white/5 hover:border-white/30"
                )}
            >
                <div className="flex items-center gap-4 md:gap-8 min-w-0">
                    <div className={clsx("p-3 md:p-5 rounded-full shrink-0", activeGuide === 'ENS' ? "bg-latent-purple/20" : "bg-white/5")}>
                        <Globe size={28} className="md:w-12 md:h-12" />
                    </div>
                    <div className="flex flex-col gap-1 md:gap-3 min-w-0">
                        <span className="text-lg sm:text-2xl md:text-3xl font-bold tracking-wider truncate">GET_AN_ENS_NAME</span>
                        <span className="text-xs md:text-lg opacity-80 font-mono uppercase tracking-widest">Identity Manual</span>
                    </div>
                </div>
                {activeGuide === 'ENS' ? <ChevronUp size={24} className="shrink-0" /> : <ChevronDown size={24} className="shrink-0" />}
            </button>
        </div>

        {/* GUIDE CONTENT AREA */}
        {activeGuide === 'CRYPTO' && <CryptoGuide />}
        {activeGuide === 'ENS' && <ENSGuide />}

      </div>
    </ModalContainer>
  );
};
