import { useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

interface Line {
  id: number;
  text: string;
}

const BOOT_LINES: Line[] = [
  { id: 1, text: 'kernel firewall online' },
  { id: 2, text: 'five windows mounted' },
];

/** LATEST_LOGS: three plain lines of what just happened, and the door to the real dev log. */
export const LogWindow = () => {
  const openModal = useStore((s) => s.openModal);
  const [lines, setLines] = useState<Line[]>(BOOT_LINES);

  useEffect(() => {
    let id = 10;
    const push = (text: string) => setLines((prev) => [...prev.slice(-2), { id: id++, text }]);
    const name = (panel: string) => ({ identity: 'IDENTITY_CORE', social: 'SOCIAL_UPLINK', feed: 'LATEST_LOGS', art: 'ART_DB', video: 'HOLO_COMM' })[panel] ?? panel;
    const unsubs = [
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        if (p.index === 0) setLines([]); // a new run starts a clean log
        push(`wave ${p.index + 1}/${p.total} · ${p.label.toLowerCase()}`);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, (p) => push(`${name(p.id)} went offline`)),
      GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => push(`${name(p.id)} restored`)),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => push(`${name(p.id)} hijacked`)),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => push(`${name(p.id)} boost: ${p.buffLabel.toLowerCase()}`)),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () => push('overlord terminated')),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  return (
    <div className="h-full flex items-stretch gap-3 p-2.5 font-mono">
      <ol aria-live="polite" className="flex-1 min-w-0 flex flex-col justify-end gap-1 text-[12px] leading-4 text-[#b9cbb8]">
        {lines.map((l) => (
          <li key={l.id} className="truncate">
            <span className="text-primary-green-light">&gt;</span> {l.text}
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={() => {
          AudioSystem.playClick();
          openModal('feed');
        }}
        className="btn quiet !min-w-0 self-center"
      >
        <ScrollText size={13} /> Dev log
      </button>
    </div>
  );
};
