import { useEffect, useRef, useState } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { useStreamInt } from './useStreamInt';

/** Wave title cards. Short, centred, and gone before the first enemy arrives. */
export const WaveBanner = () => {
  const [card, setCard] = useState<{ key: number; over: string; title: string; tip: string } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let key = 0;
    const show = (over: string, title: string, tip: string, ms: number) => {
      if (timer) clearTimeout(timer);
      setCard({ key: ++key, over, title, tip });
      timer = setTimeout(() => setCard(null), ms);
    };
    const unsubs = [
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) =>
        show(`WAVE ${p.index + 1} OF ${p.total}`, p.label, p.tip, p.index === 0 ? 2600 : 2200)
      ),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () => show('CORE BROKEN', 'OVERLORD DOWN', '', 2600)),
      GameEventBus.subscribe(GameEvents.RUN_STOP, () => setCard(null)),
    ];
    return () => {
      unsubs.forEach((u) => u());
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!card) return null;
  return (
    <div key={card.key} className="banner animate-in fade-in zoom-in-95 duration-300" role="status">
      <small>{card.over}</small>
      <h2>{card.title}</h2>
      {card.tip && <p>{card.tip}</p>}
    </div>
  );
};

export const BossBar = () => {
  const hp = useStreamInt('BOSS_HP');
  const max = useStreamInt('BOSS_MAX_HP');
  if (max <= 0) return null;
  return (
    <div className="boss">
      <b>OVERLORD_CORE</b>
      <span className="hud-bar block">
        <i style={{ width: `${Math.max(0, (hp / max) * 100)}%` }} />
        <em style={{ left: '30%' }} />
        <em style={{ left: '65%' }} />
      </span>
    </div>
  );
};

type Hint = 'restore' | 'fly' | 'repair' | 'dash' | 'overdrive' | 'hijack' | 'down';

const HINTS: Record<Hint, { text: string; ms: number }> = {
  restore: { text: 'ART_DB is down. Hold your cursor on it to restore it.', ms: 0 },
  fly: { text: 'Your ship follows the mouse and fires by itself. Fly close to what you want dead.', ms: 6000 },
  repair: { text: 'Rest your cursor on a damaged window to repair it.', ms: 4500 },
  dash: { text: 'SPACE (or right-click) dashes, and you cannot be hit mid-dash.', ms: 5000 },
  overdrive: { text: 'Overdrive is charged. Press Q.', ms: 4500 },
  hijack: { text: 'A leech has a window. Kill the leech to get it back.', ms: 5000 },
  down: { text: 'Ship down, and every window took the hit. Hold your cursor on IDENTITY_CORE to reboot faster.', ms: 0 },
};

/** One line of coaching at a time, each shown once per run, at the moment it becomes useful. */
export const CoachHint = ({ visible }: { visible: boolean }) => {
  const [hint, setHint] = useState<Hint | null>(null);
  const seen = useRef(new Set<Hint>());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: Hint | null = null;
    const set = (next: Hint | null) => {
      if (timer) clearTimeout(timer);
      current = next;
      setHint(next);
      if (next && HINTS[next].ms > 0) timer = setTimeout(() => set(null), HINTS[next].ms);
    };
    const once = (h: Hint) => {
      if (seen.current.has(h) || current === 'down' || current === 'restore') return;
      seen.current.add(h);
      set(h);
    };
    const clearIf = (h: Hint) => current === h && set(null);

    const unsubs = [
      GameEventBus.subscribe(GameEvents.RUN_STOP, () => set(null)),
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        if (p.index === 0) {
          seen.current.clear();
          set('restore');
        }
        else if (current === 'restore' || current === 'down') set(null);
        if (p.index === 1) once('dash');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_RESTORED, () => {
        if (current !== 'restore') return;
        set(null);
        once('fly');
      }),
      GameEventBus.subscribe(GameEvents.ENEMY_SPAWNED, () => {
        if (current === 'restore') set(null);
        once('fly');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, () => once('repair')),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, () => once('hijack')),
      GameEventBus.subscribe(GameEvents.PLAYER_DIED, () => set('down')),
      GameEventBus.subscribe(GameEvents.PLAYER_REVIVED, () => clearIf('down')),
      GameStream.subscribe('OVERDRIVE', (v) => {
        if (v >= 100) once('overdrive');
        else if (current === 'overdrive') set(null);
      }),
    ];
    return () => {
      unsubs.forEach((u) => u());
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!hint || !visible) return null;
  return (
    <div className="coach animate-in fade-in slide-in-from-bottom-2 duration-300" role="status">
      {HINTS[hint].text}
    </div>
  );
};

/** Screen-edge feedback: you were hit (flash), the OS is failing (red), overdrive is live (cyan). */
export const EdgeFx = () => {
  const integrity = useStreamInt('SYSTEM_INTEGRITY', 100);
  const overdrive = useStreamInt('OVERDRIVE_ACTIVE') > 0;
  const [hit, setHit] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => {
      setHit(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setHit(false), 120);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, []);
  const danger = integrity < 35 ? (35 - integrity) / 35 : 0;
  return (
    <>
      <div aria-hidden="true" className="fx-edge" style={{ opacity: hit ? 1 : danger, boxShadow: 'inset 0 0 120px rgba(255,66,56,0.65)' }} />
      <div aria-hidden="true" className="fx-edge" style={{ opacity: overdrive ? 1 : 0, boxShadow: 'inset 0 0 110px rgba(0,240,255,0.45)' }} />
    </>
  );
};
