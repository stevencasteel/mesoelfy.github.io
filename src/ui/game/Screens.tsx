import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, FolderOpen, RotateCcw } from 'lucide-react';
import { useRunStore } from '@/engine/run/useRunStore';
import { UPGRADES, UpgradeId } from '@/engine/run/upgrades';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { UPGRADE_ICONS } from './upgradeIcons';

/** Runs `handler` for a keydown while the component is mounted (ignored while a modal is open). */
const useKey = (handler: (e: KeyboardEvent) => void) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || useStore.getState().activeModal !== 'none') return;
      handler(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handler]);
};

/** False for the first moments of a screen: the player is still steering when it opens. */
const useArmed = (ms: number) => {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return armed;
};

const KIND_LABEL = { weapon: 'WEAPON', defense: 'WINDOWS', ship: 'SHIP' } as const;
/** Long enough to see the chosen card land, short enough not to feel like waiting. */
const PICK_MS = 430;

export const DraftScreen = () => {
  const offer = useRunStore((s) => s.offer);
  const wave = useRunStore((s) => s.wave);
  const taken = useRunStore((s) => s.taken);
  const pick = useRunStore((s) => s.pickUpgrade);
  const armed = useArmed(450);
  const [picked, setPicked] = useState<UpgradeId | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (!picked) return;
    const t = setTimeout(() => pick(picked), PICK_MS);
    return () => clearTimeout(t);
  }, [picked, pick]);

  const choose = useCallback(
    (id: UpgradeId | undefined) => {
      if (!armed || !id || done.current) return;
      done.current = true;
      AudioSystem.playSound('fx_level_up');
      setPicked(id);
    },
    [armed]
  );
  useKey((e) => {
    const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    if (n >= 0) choose(offer[n]);
  });

  return (
    <div className="screen" role="dialog" aria-modal="true" aria-label="Choose an upgrade" style={{ background: 'rgba(0,3,1,0.8)' }}>
      <div>
        <div className="over">WAVE {wave} CLEARED</div>
        <h2>Install an upgrade</h2>
      </div>
      <div className="cards">
        {offer.map((id, i) => {
          const def = UPGRADES[id];
          const Icon = UPGRADE_ICONS[id];
          const level = taken[id] ?? 0;
          return (
            <button
              key={id}
              type="button"
              className="card"
              data-kind={def.kind}
              data-pick={picked ? (picked === id ? 'yes' : 'no') : undefined}
              style={{ '--i': i } as React.CSSProperties}
              onMouseEnter={() => AudioSystem.playHover()}
              onClick={() => choose(id)}
            >
              <span className="card-top">
                <span>{level > 0 && id !== 'RESTORE' ? `LEVEL ${level + 1}` : KIND_LABEL[def.kind]}</span>
                <kbd>{i + 1}</kbd>
              </span>
              <Icon size={60} strokeWidth={1.6} aria-hidden="true" />
              <b>{def.name}</b>
              <p>{def.blurb}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/** A number that counts up to its value, so a result lands instead of just being there. */
const CountUp = ({ to, format }: { to: number; format: (n: number) => string }) => {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = performance.now() + 250;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 900));
      el.textContent = format(Math.round(to * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, format]);
  return <b ref={ref}>{format(0)}</b>;
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const thousands = (n: number) => n.toLocaleString('en-US');
const plain = (n: number) => String(n);
const percent = (n: number) => `${n}%`;

export const EndScreen = ({ onRetry, onBrowse, onZen }: { onRetry: () => void; onBrowse: () => void; onZen: () => void }) => {
  const summary = useRunStore((s) => s.summary);
  const won = useRunStore((s) => s.phase) === 'victory';
  const armed = useArmed(700);
  useKey((e) => {
    if (armed && e.code === 'Enter' && !(e.target instanceof HTMLElement && e.target.closest('button'))) onRetry();
  });
  if (!summary) return null;

  const stats = [
    { label: 'Score', to: summary.score, format: thousands },
    { label: 'Destroyed', to: summary.kills, format: plain },
    { label: 'Time', to: summary.seconds, format: clock },
    { label: 'Windows lost', to: summary.windowsLost, format: plain },
    ...(won ? [{ label: 'Integrity', to: summary.integrity, format: percent }] : []),
  ];

  return (
    <div
      className="screen"
      role="dialog"
      aria-modal="true"
      aria-label={won ? 'Victory' : 'Defeat'}
      style={{ background: won ? 'rgba(0,8,2,0.88)' : 'rgba(18,0,5,0.88)', '--c': won ? 'var(--os)' : 'var(--danger)' } as React.CSSProperties}
    >
      <div>
        <div className="over">{won ? 'OVERLORD DOWN' : `OVERRUN ON WAVE ${summary.wave}`}</div>
        <h2>{won ? 'System secured' : 'System compromised'}</h2>
      </div>

      {summary.rank && <div className="rank" role="img" aria-label={`Rank ${summary.rank}`}>{summary.rank}</div>}

      <div className="stats">
        {stats.map((s, i) => (
          <div key={s.label} style={{ '--i': i } as React.CSSProperties}>
            <span>{s.label}</span>
            <CountUp to={s.to} format={s.format} />
          </div>
        ))}
      </div>

      <div className="actions">
        <button type="button" className="btn primary" onClick={onRetry} disabled={!armed}>
          <RotateCcw size={16} aria-hidden="true" /> {won ? 'Run it again' : 'Try again'}
        </button>
        <button type="button" className="btn" onClick={onBrowse} disabled={!armed}>
          <FolderOpen size={16} aria-hidden="true" /> Browse the portfolio
        </button>
        {won && (
          <button type="button" className="btn quiet" onClick={onZen} disabled={!armed}>
            Zen mode
          </button>
        )}
      </div>
    </div>
  );
};

export const PauseScreen = ({ onResume, onRetry, onQuit }: { onResume: () => void; onRetry: () => void; onQuit: () => void }) => (
  <div className="screen" role="dialog" aria-modal="true" aria-label="Paused" style={{ background: 'rgba(0,3,1,0.8)' }}>
    <h2>Paused</h2>
    <div className="actions">
      <button type="button" className="btn primary" onClick={onResume} autoFocus>
        <Play size={16} aria-hidden="true" /> Resume
      </button>
      <button type="button" className="btn" onClick={onRetry}>
        <RotateCcw size={16} aria-hidden="true" /> Restart run
      </button>
      <button type="button" className="btn" onClick={onQuit}>
        <FolderOpen size={16} aria-hidden="true" /> Quit to portfolio
      </button>
    </div>
  </div>
);
