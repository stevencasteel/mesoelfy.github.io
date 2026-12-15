import { useEffect, useState, useRef, memo } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import galleryRaw from '@/engine/config/static/gallery.json';

interface ArtItem {
  id: string;
  uniqueId: string;
  title: string;
  thumb: string;
}

const GRID_SIZE = 12;

/**
 * Combat ground layer: while combat is live (<html data-meso-combat="live">) the tile micro-labels
 * are deliberately HIDDEN (not left half-visible under the scrim); the portraits stay as dim
 * texture. Hovering a tile brings its label back.
 */
const COMBAT_HIDE = '[html[data-meso-combat=live]_&]:opacity-0 group-hover/tile:!opacity-100 transition-opacity';

const SPEEDS = [
    { min: 4000, max: 4500 },
    { min: 5000, max: 5500 },
    { min: 6000, max: 6500 }
];

// HOISTED FUNCTIONS TO PREVENT RE-ALLOCATION ON RENDER
const shuffle = <T,>(array: T[]): T[] => {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
};

const getNextTime = () => {
    const tier = SPEEDS[Math.floor(Math.random() * SPEEDS.length)];
    const duration = tier.min + Math.random() * (tier.max - tier.min);
    return Date.now() + duration;
};

const ArtCell = memo(({ item, isDestroyed, onClick }: { item: ArtItem | undefined; isDestroyed: boolean; onClick: (id: string, e: React.MouseEvent) => void }) => {
    const key = item ? item.uniqueId : 'empty';
    const seed = item ? (item.uniqueId.charCodeAt(0) + item.uniqueId.charCodeAt(item.uniqueId.length - 1)) : 0;
    const duration = 0.6 + (seed % 6) * 0.08;

    return (
        <div className="relative w-full aspect-square bg-[#030706] border-transparent overflow-hidden rounded-[1px]">
            <AnimatePresence mode="popLayout" initial={false}>
                {item ? (
                    <motion.button
                        key={key}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: duration, ease: "easeInOut" }}
                        onClick={(e) => onClick(item.uniqueId, e)}
                        onMouseEnter={(e) => !isDestroyed && AudioSystem.playHover(getPan(e))}
                        className={clsx(
                            "absolute inset-0 w-full h-full group/tile border flex items-center justify-center transition-colors bg-[#030706]",
                            isDestroyed
                                ? "border-[#FF3B30]/20 cursor-default"
                                : "border-primary-green-dim/30 hover:border-primary-green-light hover:shadow-[0_0_15px_rgba(120,246,84,0.3)] cursor-pointer"
                        )}
                    >
                        <div className={clsx("absolute inset-0 transition-colors z-0", isDestroyed ? "bg-[#FF3B30]/5" : "bg-[#040B08] group-hover/tile:bg-primary-green/10")} />
                        {/* The thumbnail stays mounted (just hidden) while the panel is breached, so it is
                            already fetched + decoded and reappears instantly on SYSTEM RESTORED. */}
                        <img
                            src={item.thumb} alt={item.title} loading="eager" decoding="async"
                            className={clsx(
                                "relative z-10 w-[95%] h-[95%] object-contain pointer-events-none drop-shadow-[0_0_5px_rgba(0,0,0,0.85)] scale-110 group-hover/tile:scale-100 brightness-[0.82] saturate-[0.9] contrast-[1.08] group-hover/tile:brightness-110 group-hover/tile:saturate-100 group-hover/tile:contrast-100 transition-all duration-300 ease-out",
                                isDestroyed ? "opacity-0" : "opacity-100"
                            )}
                        />
                        {!isDestroyed && (
                            /* Light cyber-glass scrim (clears on hover) */
                            <div className="absolute inset-0 z-[15] pointer-events-none bg-gradient-to-b from-[#020A07]/20 via-transparent to-[#020A07]/30 group-hover/tile:opacity-0 transition-opacity duration-300" />
                        )}
                        {!isDestroyed && (
                            /* Per-tile dark inner frame + vignette: bright portraits sit back behind the
                               arena layer while the face/centre stays recognizable (eases off on hover). */
                            <div aria-hidden="true" className="absolute inset-0 z-[16] pointer-events-none shadow-[inset_0_0_0_1px_rgba(0,0,0,0.9),inset_0_0_20px_6px_rgba(1,6,4,0.62)] group-hover/tile:opacity-30 transition-opacity duration-300" />
                        )}
                        <div className={clsx("absolute top-0 left-0 z-20", !isDestroyed && COMBAT_HIDE)}>
                            <div className={clsx("text-[11px] font-tech font-bold leading-none px-1.5 py-1 border-b border-r border-transparent transition-colors", isDestroyed ? "bg-[#FF3B30]/25 text-[#FF5A4F] animate-pulse" : "bg-black/80 text-primary-green-light group-hover/tile:text-white")}>
                                {isDestroyed ? "ERR" : item.id}
                            </div>
                        </div>
                        {!isDestroyed && <div className={clsx("absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-primary-green-dim/50 group-hover/tile:border-primary-green-light z-20", COMBAT_HIDE)} />}
                    </motion.button>
                ) : (
                    <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 w-full h-full bg-black/20" />
                )}
            </AnimatePresence>
        </div>
    );
});

ArtCell.displayName = "ArtCell";

export const LiveArtGrid = () => {
  const openModal = useStore((s) => s.openModal);
  const setSelectedArtId = useStore((s) => s.setSelectedArtId);
  const panelState = useGameStore((state) => state.panels[PanelId.ART]);
  const isDestroyed = panelState ? panelState.isDestroyed : false;

  const [displayItems, setDisplayItems] = useState<ArtItem[]>(() => (galleryRaw as ArtItem[]).slice(0, GRID_SIZE));

  const deckRef = useRef<ArtItem[]>([]);
  const displayItemsRef = useRef<ArtItem[]>([]);
  const nextUpdateTimesRef = useRef<number[]>([]);

  useEffect(() => {
      const fullDeck = shuffle([...(galleryRaw as ArtItem[])]);
      const initialHand = fullDeck.splice(0, GRID_SIZE);

      deckRef.current = fullDeck;
      displayItemsRef.current = initialHand;

      nextUpdateTimesRef.current = Array.from({ length: GRID_SIZE }, () => {
          return Date.now() + 2000 + (Math.random() * 8000);
      });

      const timer = setTimeout(() => {
          setDisplayItems(initialHand);
      }, 0);

      return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
      if (isDestroyed) return;

      const tick = setInterval(() => {
          const now = Date.now();
          const updates: { index: number; newItem: ArtItem }[] = [];
          const currentGrid = displayItemsRef.current;

          for (let i = 0; i < GRID_SIZE; i++) {
              if (now >= nextUpdateTimesRef.current[i]) {
                  if (deckRef.current.length === 0) {
                      const activeIds = new Set(currentGrid.map(item => item?.uniqueId).filter(Boolean));
                      const newDeck = (galleryRaw as ArtItem[]).filter(item => !activeIds.has(item.uniqueId));
                      deckRef.current = shuffle(newDeck);
                  }

                  const nextCard = deckRef.current.pop();

                  if (nextCard) {
                      currentGrid[i] = nextCard;
                      updates.push({ index: i, newItem: nextCard });
                      nextUpdateTimesRef.current[i] = getNextTime();
                  }
              }
          }

          if (updates.length > 0) {
              setDisplayItems([...currentGrid]);
          }

      }, 200);

      return () => clearInterval(tick);
  }, [isDestroyed]);

  const handleClick = (id: string, e: React.MouseEvent) => {
      if (isDestroyed) return;
      AudioSystem.playClick(getPan(e));
      setSelectedArtId(id);
      openModal('gallery');
  };

  return (
    <div className="relative w-full p-2">
        <div className={clsx("grid grid-cols-3 gap-1 w-full content-start transition-opacity duration-500", isDestroyed ? "pointer-events-none opacity-50 grayscale" : "")}>
            {Array.from({ length: GRID_SIZE }).map((_, i) => (
                <ArtCell key={i} item={displayItems[i]} isDestroyed={isDestroyed} onClick={handleClick} />
            ))}
        </div>
        {/* Subtle dark emerald CRT scanline veil over the grid */}
        <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2 z-30 rounded-[1px] bg-[linear-gradient(rgba(4,14,9,0)_50%,rgba(2,12,7,0.2)_50%)] bg-[length:100%_3px] shadow-[inset_0_0_18px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-primary-green-dim/15"
        />
    </div>
  );
};
