import { useEffect, useRef, useState } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { getScenarioByIndex } from '@/engine/config/Scenarios';
import { EnemyType } from '@/engine/config/Identifiers';
import { useStreamInt } from './useStreamInt';
import { EnemyGlyph } from './EnemyGlyph';

interface Card {
  key: number;
  over: string;
  title: string;
  tip: string;
  debut: EnemyType | null;
  tone: 'os' | 'boss' | 'win';
  ms: number;
}

/**
 * Wave title cards. A band opens across the arena, the title types in letter by letter, the enemy
 * this wave introduces is drawn in its role colour, and the band shuts before the first one arrives.
 * The whole move is one CSS timeline driven by --ms.
 */
export const WaveBanner = () => {
  const [card, setCard] = useState<Card | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let key = 0;
    const show = (next: Omit<Card, 'key'>) => {
      if (timer) clearTimeout(timer);
      setCard({ key: ++key, ...next });
      timer = setTimeout(() => setCard(null), next.ms);
    };
    const unsubs = [
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        const stage = getScenarioByIndex(p.index);
        show({
          over: stage.isBossStage ? 'WARNING' : `WAVE ${p.index + 1} OF ${p.total}`,
          title: p.label,
          tip: p.tip,
          debut: stage.debut,
          tone: stage.isBossStage ? 'boss' : 'os',
          ms: p.index === 0 ? 2900 : 2500,
        });
      }),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () =>
        show({ over: 'CORE BROKEN', title: 'OVERLORD DOWN', tip: '', debut: null, tone: 'win', ms: 2700 })
      ),
      GameEventBus.subscribe(GameEvents.RUN_STOP, () => setCard(null)),
    ];
    return () => {
      unsubs.forEach((u) => u());
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!card) return null;
  return (
    <div key={card.key} className="banner" data-tone={card.tone} style={{ '--ms': `${card.ms}ms` } as React.CSSProperties} role="status">
      <div className="banner-band">
        <small>{card.over}</small>
        <h2 aria-label={card.title} style={{ '--n': card.title.length } as React.CSSProperties}>
          {Array.from(card.title, (ch, i) => (
            <span key={i} aria-hidden="true" style={{ '--i': i } as React.CSSProperties}>{ch === ' ' ? '\u00a0' : ch}</span>
          ))}
        </h2>
        {card.tip && (
          <p>
            {card.debut && <EnemyGlyph type={card.debut} size={34} />}
            {card.tip}
          </p>
        )}
      </div>
    </div>
  );
};

export const BossBar = () => {
  const hp = useStreamInt('BOSS_HP');
  const max = useStreamInt('BOSS_MAX_HP');
  if (max <= 0) return null;
  const share = Math.max(0, hp / max);
  return (
    <div className="boss" data-phase={share > 0.65 ? 1 : share > 0.3 ? 2 : 3}>
      <b>OVERLORD_CORE</b>
      <span className="hud-bar block">
        <s style={{ transform: `scaleX(${share})` }} />
        <i style={{ transform: `scaleX(${share})` }} />
        <em style={{ left: '30%' }} />
        <em style={{ left: '65%' }} />
      </span>
    </div>
  );
};

type Hint = 'restore' | 'fly' | 'repair' | 'dash' | 'overdrive' | 'hijack' | 'down';

const HINTS: Record<Hint, { text: string; ms: number; tone?: 'mend' | 'hijack' }> = {
  restore: { text: 'ART_DB is down. Hold your cursor on it.', ms: 0, tone: 'mend' },
  fly: { text: 'You fire by yourself. Fly close to what you want dead.', ms: 4500 },
  repair: { text: 'Hold your cursor on a damaged window to repair it.', ms: 4000, tone: 'mend' },
  dash: { text: 'SPACE or right-click to dash. Nothing hits you mid-dash.', ms: 4500 },
  overdrive: { text: 'Overdrive charged. Press Q.', ms: 4000 },
  hijack: { text: 'Kill the leech to take the window back.', ms: 4000, tone: 'hijack' },
  down: { text: 'Ship down. Hold your cursor on IDENTITY_CORE to reboot faster.', ms: 0, tone: 'mend' },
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
      // The boss has the player's full attention; only a dead ship is worth interrupting for
      if (GameStream.get('BOSS_MAX_HP') > 0) return;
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
    <div key={hint} className="coach" data-tone={HINTS[hint].tone} role="status">
      {HINTS[hint].text}
    </div>
  );
};

/** Screen-edge feedback: you were hit (flash), the OS is failing (red heartbeat), overdrive is live (cyan). */
export const EdgeFx = () => {
  const integrity = useStreamInt('SYSTEM_INTEGRITY', 100);
  const overdrive = useStreamInt('OVERDRIVE_ACTIVE') > 0;
  const [hits, setHits] = useState(0);
  useEffect(() => GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => setHits((n) => n + 1)), []);
  return (
    <>
      {integrity < 30 && integrity > 0 && <div aria-hidden="true" className="fx-edge fail" />}
      <div aria-hidden="true" className="fx-edge over" style={{ opacity: overdrive ? 1 : 0 }} />
      {hits > 0 && <div key={hits} aria-hidden="true" className="fx-edge hit" />}
    </>
  );
};
