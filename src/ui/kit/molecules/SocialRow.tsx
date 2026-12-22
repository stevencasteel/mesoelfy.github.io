import { Crosshair, Github, Image as ImageIcon, LucideIcon, Twitter, Video, Youtube } from 'lucide-react';
import socials from '@/engine/config/static/socials.json';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';

const ICONS: Record<string, LucideIcon> = { twitter: Twitter, youtube: Youtube, github: Github, video: Video, crosshair: Crosshair, image: ImageIcon };

/** SOCIAL_UPLINK: the way out to everywhere else. */
export const SocialRow = () => (
  <div className="socials">
    {socials.map((s) => {
      const Icon = ICONS[s.icon] ?? Crosshair;
      return (
        <a
          key={s.name}
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
          onMouseEnter={(e) => AudioSystem.playHover(getPan(e))}
          onClick={(e) => AudioSystem.playClick(getPan(e))}
        >
          <Icon size={20} aria-hidden="true" />
          <span>{s.name}</span>
        </a>
      );
    })}
  </div>
);
