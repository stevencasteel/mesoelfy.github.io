import { useState } from 'react';
import { User, Mail } from 'lucide-react';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { VitalsRing } from '@/ui/kit/atoms/VitalsRing';
import { useRunStore } from '@/engine/run/useRunStore';
import { UPGRADES, UpgradeId } from '@/engine/run/upgrades';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

/** IDENTITY_CORE: the pilot (hull + reboot crystal), the build taken this run, and who made this. */
export const CoreWindow = () => {
  const taken = useRunStore((s) => s.taken);
  const openModal = useStore((s) => s.openModal);
  const [hp, setHp] = useState({ now: 20, max: 20 });
  useGameStream('PLAYER_HEALTH', (v) => setHp((h) => (h.now === v ? h : { ...h, now: v })));
  useGameStream('PLAYER_MAX_HEALTH', (v) => setHp((h) => (h.max === v ? h : { ...h, max: v })));

  const open = (modal: 'about' | 'contact') => {
    AudioSystem.playClick();
    openModal(modal);
  };
  const build = Object.entries(taken) as [UpgradeId, number][];

  return (
    <div className="h-full flex flex-col items-center gap-3 px-4 py-3 min-h-0">
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2 w-full">
        <VitalsRing isDead={hp.now <= 0} health={hp.now} maxHealth={hp.max} />
        <div className="text-[11px] tracking-[0.16em] text-gray-300 font-mono">
          {hp.now <= 0 ? <span className="text-[#00F0FF]">SHIP DOWN · REBOOTING</span> : `HULL ${Math.ceil(hp.now)} / ${hp.max}`}
        </div>
      </div>

      {build.length > 0 && (
        <ul aria-label="Installed upgrades" className="flex flex-wrap justify-center gap-1.5 w-full">
          {build.map(([id, n]) => (
            <li key={id} className="px-2 py-1 text-[10px] font-mono border border-primary-green/30 text-primary-green-light rounded-sm">
              {UPGRADES[id].name}
              {n > 1 ? ` ×${n}` : ''}
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-2 gap-2 w-full flex-none">
        <button type="button" onClick={() => open('about')} className="btn quiet !min-w-0 !px-2 !gap-1.5 !tracking-[0.06em] whitespace-nowrap">
          <User size={13} /> About me
        </button>
        <button type="button" onClick={() => open('contact')} className="btn quiet !min-w-0 !px-2 !gap-1.5 !tracking-[0.06em] whitespace-nowrap">
          <Mail size={13} /> Contact
        </button>
      </div>
    </div>
  );
};
