import { Twitter, Youtube, Github, Video, Crosshair, Image as ImageIcon, AlertTriangle } from 'lucide-react';
import socials from '@/engine/config/static/socials.json';
import { useAudio } from '@/ui/hooks/useAudio';
import { getPan } from '@/engine/audio/AudioUtils';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';

const IconMap: Record<string, any> = { twitter: Twitter, youtube: Youtube, github: Github, video: Video, crosshair: Crosshair, image: ImageIcon };

interface SocialRowProps { layout?: 'grid' | 'column'; }

export const SocialRow = ({ layout = 'grid' }: SocialRowProps) => {
  const panelState = useGameStore((state) => state.panels[PanelId.SOCIAL]);
  const isDestroyed = panelState ? panelState.isDestroyed : false;
  const audio = useAudio();

  return (
    <div className={clsx("gap-1.5 h-full content-center relative p-2 overflow-hidden", layout === 'grid' ? "grid grid-cols-3 auto-rows-fr max-h-[140px]" : "flex flex-col", isDestroyed ? "pointer-events-none" : "")}>
      {socials.map((social, idx) => {
        const Icon = isDestroyed ? AlertTriangle : (IconMap[social.icon] || Crosshair);
        const isGlitch = isDestroyed && (idx % 2 === 0);
        return (
          <a
            key={social.name} href={isDestroyed ? undefined : social.url} target="_blank" rel="noopener noreferrer"
            onMouseEnter={(e) => !isDestroyed && audio.playHover(getPan(e))} onClick={(e) => !isDestroyed && audio.playClick(getPan(e))}
            className={clsx("group flex items-center min-h-0 p-1.5 border transition-all duration-200", layout === 'grid' ? "flex-col justify-center" : "flex-row gap-4 justify-start px-4 h-12", isDestroyed ? "border-[#FF3B30]/20 bg-[#FF3B30]/5 grayscale" : "border-primary-green-dim/40 bg-black/80 hover:bg-primary-green/10 hover:border-primary-green-light hover:shadow-[0_0_15px_rgba(120,246,84,0.2)]")}
          >
            <Icon className={clsx("transition-transform duration-200", layout === 'grid' ? "w-5 h-5 mb-1" : "w-6 h-6", isDestroyed ? "text-[#FF3B30] animate-pulse" : "text-primary-green-light group-hover:text-white group-hover:scale-110", isGlitch ? "translate-x-1" : "")} style={!isDestroyed ? { filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.5))' } : {}} />
            <span className={clsx("uppercase tracking-wide whitespace-nowrap font-tech font-bold transition-[color,opacity] duration-200", layout === 'grid' ? "text-[11px]" : "text-xs", isDestroyed ? "text-[#FF3B30]/80" : "text-gray-300 group-hover:text-white")}>{isDestroyed ? (isGlitch ? "ERR_404" : "NULL") : social.name}</span>
          </a>
        );
      })}
    </div>
  );
};
