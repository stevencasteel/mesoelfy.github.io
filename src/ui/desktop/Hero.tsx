import { Play } from 'lucide-react';
import identity from '@/engine/config/static/identity.json';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { Wordmark } from '@/ui/game/Wordmark';

const CALM = { red: 0, purple: 0 };

/** The middle of the desktop when nothing is attacking it: whose place this is, and the way back in. */
export const Hero = ({ onDefend }: { onDefend: () => void }) => (
  <section className="hero">
    <Wordmark mix={CALM} />
    <h2>{identity.class}</h2>
    <p>{identity.bio}</p>
    <button type="button" className="btn primary" onClick={onDefend} onMouseEnter={() => AudioSystem.playHover()}>
      <Play size={16} aria-hidden="true" /> Defend the desktop
    </button>
  </section>
);
