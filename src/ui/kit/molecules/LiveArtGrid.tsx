import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { useRunStore } from '@/engine/run/useRunStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { getPan } from '@/engine/audio/AudioUtils';
import galleryRaw from '@/engine/config/static/gallery.json';

interface ArtItem {
  id: string;
  uniqueId: string;
  title: string;
  thumb: string;
}

const GALLERY = galleryRaw as ArtItem[];
const GRID_SIZE = 12;
/** One portrait is replaced at a time, so the wall is alive but never busy. */
const SWAP_MS = 900;

const shuffled = (items: readonly ArtItem[]): ArtItem[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** The incoming portrait fades in over the outgoing one, which is dropped once it is covered. */
const ArtCell = memo(({ item, onOpen }: { item: ArtItem; onOpen: (id: string, e: React.MouseEvent) => void }) => {
  const [under, setUnder] = useState(item);
  return (
    <button type="button" className="art" aria-label={item.title} onClick={(e) => onOpen(item.uniqueId, e)} onMouseEnter={(e) => AudioSystem.playHover(getPan(e))}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {under !== item && <img src={under.thumb} alt="" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={item.uniqueId} className={under !== item ? 'in' : undefined} src={item.thumb} alt="" onAnimationEnd={() => setUnder(item)} />
      <span>{item.id}</span>
    </button>
  );
});
ArtCell.displayName = 'ArtCell';

/** ART_DB: a wall of portraits from the gallery. It holds still during a fight. */
export const LiveArtGrid = () => {
  const openModal = useStore((s) => s.openModal);
  const setSelectedArtId = useStore((s) => s.setSelectedArtId);
  const [items, setItems] = useState<ArtItem[]>(() => GALLERY.slice(0, GRID_SIZE));
  const deck = useRef<ArtItem[]>([]);

  useEffect(() => {
    const cards = shuffled(GALLERY);
    const first = setTimeout(() => setItems(cards.splice(0, GRID_SIZE)), 0);
    deck.current = cards;
    let last = -1;
    const tick = setInterval(() => {
      if (document.hidden || useRunStore.getState().phase === 'playing') return;
      setItems((now) => {
        if (!deck.current.length) deck.current = shuffled(GALLERY.filter((a) => !now.includes(a)));
        const next = deck.current.pop();
        if (!next || now.includes(next)) return now;
        let i = Math.floor(Math.random() * GRID_SIZE);
        if (i === last) i = (i + 1) % GRID_SIZE;
        last = i;
        return now.map((a, k) => (k === i ? next : a));
      });
    }, SWAP_MS);
    return () => {
      clearTimeout(first);
      clearInterval(tick);
    };
  }, []);

  const open = useCallback(
    (id: string, e: React.MouseEvent) => {
      AudioSystem.playClick(getPan(e));
      setSelectedArtId(id);
      openModal('gallery');
    },
    [openModal, setSelectedArtId]
  );

  return (
    <div className="artwall">
      {items.map((item, i) => (
        <ArtCell key={i} item={item} onOpen={open} />
      ))}
    </div>
  );
};
