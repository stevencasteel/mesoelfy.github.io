import { useState } from 'react';
import { User, Mail } from 'lucide-react';
import { useGameStream } from '@/ui/hooks/useGameStream';
import { VitalsRing } from '@/ui/kit/atoms/VitalsRing';
import { useRunStore } from '@/engine/run/useRunStore';
import { UPGRADES, UpgradeId } from '@/engine/run/upgrades';
import { SECTOR_SCENARIOS } from '@/engine/config/Scenarios';
import { UPGRADE_ICONS } from '@/ui/game/upgradeIcons';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

/** One upgrade is picked between waves, so a full build is one slot short of the campaign. */
const SLOTS = SECTOR_SCENARIOS.length - 1;

/** IDENTITY_CORE: the pilot (hull + reboot crystal), the build taken this run, and who made this. */
export const CoreWindow = () => {
  const taken = useRunStore((s) => s.taken);
  const live = useRunStore((s) => s.phase === 'playing' || s.phase === 'draft');
  const openModal = useStore((s) => s.openModal);
  const [hp, setHp] = useState({ now: 20, max: 20 });
  useGameStream('PLAYER_HEALTH', (v) => setHp((h) => (h.now === Math.ceil(v) ? h : { ...h, now: Math.ceil(v) })));
  useGameStream('PLAYER_MAX_HEALTH', (v) => setHp((h) => (h.max === v ? h : { ...h, max: v })));

  const open = (modal: 'about' | 'contact') => {
    AudioSystem.playClick();
    openModal(modal);
  };
  const build = (Object.entries(taken) as [UpgradeId, number][]).flatMap(([id, n]) => Array<UpgradeId>(n).fill(id));

  return (
    <div className="core-body">
      <div className="core-ring">
        <VitalsRing isDead={hp.now <= 0} health={hp.now} maxHealth={hp.max} />
      </div>
      {live && (
        <p className="core-hull" data-down={hp.now <= 0 ? 1 : 0}>
          {hp.now <= 0 ? 'SHIP DOWN · REBOOTING' : <>HULL <b>{hp.now}</b> / {hp.max}</>}
        </p>
      )}

      {live && (
        <ul className="slots" aria-label="Installed upgrades">
          {Array.from({ length: SLOTS }, (_, i) => {
            const id = build[i];
            const Icon = id ? UPGRADE_ICONS[id] : null;
            return (
              <li key={i} data-kind={id ? UPGRADES[id].kind : undefined} title={id ? `${UPGRADES[id].name}: ${UPGRADES[id].blurb}` : 'Empty slot'}>
                {Icon && <Icon size={18} strokeWidth={2} aria-label={UPGRADES[id].name} />}
              </li>
            );
          })}
        </ul>
      )}

      {!live && (
        <div className="grid grid-cols-2 gap-2 w-full flex-none">
          <button type="button" onClick={() => open('about')} className="btn quiet !min-w-0 !px-2 !gap-1.5 !tracking-[0.06em] whitespace-nowrap">
            <User size={13} /> About me
          </button>
          <button type="button" onClick={() => open('contact')} className="btn quiet !min-w-0 !px-2 !gap-1.5 !tracking-[0.06em] whitespace-nowrap">
            <Mail size={13} /> Contact
          </button>
        </div>
      )}
    </div>
  );
};
