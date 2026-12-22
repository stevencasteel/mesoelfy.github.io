import { useEffect, useState } from 'react';
import {
  MousePointer2, ShieldPlus, Zap, Play, FolderOpen, RotateCcw, Split, Gauge, Bomb, Rocket, Orbit,
  Crosshair, BrickWall, Wrench, Shield, Wind, BatteryCharging, HeartPulse, LucideIcon,
} from 'lucide-react';
import { useRunStore } from '@/engine/run/useRunStore';
import { UPGRADES, UpgradeId } from '@/engine/run/upgrades';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';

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

const HowTo = ({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) => (
  <div className="flex flex-col items-center gap-2 w-[200px]">
    <Icon size={26} className="text-primary-green" />
    <b className="text-[12px] tracking-[0.22em] text-white">{title}</b>
    <span className="text-[13px] leading-5 text-[#a9bfa8]">{text}</span>
  </div>
);

export const TitleScreen = ({ onStart, onBrowse }: { onStart: () => void; onBrowse: () => void }) => {
  const graphicsMode = useStore((s) => s.graphicsMode);
  const setGraphicsMode = useStore((s) => s.setGraphicsMode);
  const openModal = useStore((s) => s.openModal);
  const activeModal = useStore((s) => s.activeModal);

  useKey((e) => {
    const onControl = e.target instanceof HTMLElement && e.target.closest('button, a, input');
    if (e.code === 'Enter' && !onControl) onStart();
  });

  return (
    <main
      className="screen"
      style={{ background: 'radial-gradient(ellipse at 50% 35%, #0b1f0c 0%, #020602 55%, #000 100%)', visibility: activeModal === 'none' ? 'visible' : 'hidden' }}
    >
      <div className="flex flex-col items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/ui/logo_combination.svg" alt="mesoelfy" className="w-[min(420px,70vw)] h-auto drop-shadow-[0_0_30px_rgba(120,246,84,0.45)]" />
        <h1 className="text-[clamp(18px,2.4vw,30px)] tracking-[0.14em]">YOUR DESKTOP IS UNDER ATTACK</h1>
        <p className="lead">
          The windows of this portfolio are what you are defending. Fly your cursor, keep them online, and break the
          thing that is coming for them. One run takes about four minutes.
        </p>
      </div>

      <div className="flex flex-wrap justify-center gap-10">
        <HowTo icon={MousePointer2} title="FLY" text="The ship follows your mouse and fires on its own." />
        <HowTo icon={ShieldPlus} title="REPAIR" text="Rest your cursor on a hurt window. Each one online gives you a perk." />
        <HowTo icon={Zap} title="SURVIVE" text="SPACE to dash. Q for overdrive when it is charged." />
      </div>

      <div className="flex flex-col items-center gap-3">
        <button type="button" className="btn primary" onClick={onStart} autoFocus>
          <Play size={16} /> Defend the system
          <span className="opacity-60 text-[10px] tracking-normal">ENTER</span>
        </button>
        <button type="button" className="btn" onClick={onBrowse}>
          <FolderOpen size={16} /> Just browse the portfolio
        </button>
      </div>

      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" className="btn quiet" onClick={() => setGraphicsMode(graphicsMode === 'POTATO' ? 'HIGH' : 'POTATO')}>
          Graphics: {graphicsMode === 'POTATO' ? 'low' : 'high'}
        </button>
        <button type="button" className="btn quiet" onClick={() => openModal('donate')}>
          Support
        </button>
      </div>
    </main>
  );
};

const ICONS: Record<UpgradeId, LucideIcon> = {
  SPLIT: Split, RAPID: Gauge, HEAVY: Bomb, SEEKER: Rocket, WINGMAN: Orbit, SIGHT: Crosshair,
  FIREWALL: BrickWall, PATCH: Wrench, HULL: Shield, PHASE: Wind, SURGE: BatteryCharging, RESTORE: HeartPulse,
};

export const DraftScreen = () => {
  const offer = useRunStore((s) => s.offer);
  const wave = useRunStore((s) => s.wave);
  const taken = useRunStore((s) => s.taken);
  const pick = useRunStore((s) => s.pickUpgrade);
  // The player is still steering when this opens: ignore input for a beat
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 450);
    return () => clearTimeout(t);
  }, []);

  const choose = (id: UpgradeId | undefined) => {
    if (!armed || !id) return;
    AudioSystem.playSound('fx_level_up');
    pick(id);
  };
  useKey((e) => {
    const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    if (n >= 0) choose(offer[n]);
  });

  return (
    <div className="screen animate-in fade-in duration-300" role="dialog" aria-modal="true" aria-label="Choose an upgrade" style={{ background: 'rgba(0,4,1,0.86)' }}>
      <div>
        <div className="text-[12px] tracking-[0.4em] text-primary-green mb-3">WAVE {wave} CLEARED</div>
        <h2>Install an upgrade</h2>
      </div>
      <div className="cards">
        {offer.map((id, i) => {
          const def = UPGRADES[id];
          const Icon = ICONS[id];
          const level = taken[id] ?? 0;
          return (
            <button key={id} type="button" className="card" disabled={!armed} onClick={() => choose(id)}>
              <kbd>{i + 1}</kbd>
              <Icon size={40} strokeWidth={1.5} />
              <b>{def.name}</b>
              <span>{def.blurb}</span>
              <small>{level > 0 && id !== 'RESTORE' ? `LEVEL ${level + 1}` : def.kind.toUpperCase()}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export const EndScreen = ({ onRetry, onBrowse, onZen }: { onRetry: () => void; onBrowse: () => void; onZen: () => void }) => {
  const summary = useRunStore((s) => s.summary);
  const won = useRunStore((s) => s.phase) === 'victory';
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 700);
    return () => clearTimeout(t);
  }, []);
  useKey((e) => {
    if (armed && e.code === 'Enter' && !(e.target instanceof HTMLElement && e.target.closest('button'))) onRetry();
  });
  if (!summary) return null;

  return (
    <div
      className="screen animate-in fade-in duration-700"
      role="dialog"
      aria-modal="true"
      aria-label={won ? 'Victory' : 'Defeat'}
      style={{ background: won ? 'rgba(0,10,2,0.95)' : 'rgba(14,0,0,0.95)' }}
    >
      <div>
        <div className="text-[12px] tracking-[0.4em] mb-3" style={{ color: won ? 'var(--os)' : 'var(--danger)' }}>
          {won ? 'OVERLORD TERMINATED' : `OVERRUN ON WAVE ${summary.wave}`}
        </div>
        <h2>{won ? 'SYSTEM SECURED' : 'SYSTEM COMPROMISED'}</h2>
      </div>

      {summary.rank && (
        <div className="text-[96px] leading-none font-header font-black text-primary-green drop-shadow-[0_0_30px_rgba(120,246,84,0.6)]" aria-label={`Rank ${summary.rank}`}>
          {summary.rank}
        </div>
      )}

      <div className="stats">
        <div><span className="hud-label">Score</span><b>{summary.score.toLocaleString('en-US')}</b></div>
        <div><span className="hud-label">Destroyed</span><b>{summary.kills}</b></div>
        <div><span className="hud-label">Time</span><b>{clock(summary.seconds)}</b></div>
        <div><span className="hud-label">Windows lost</span><b>{summary.windowsLost}</b></div>
        {won && <div><span className="hud-label">Integrity</span><b>{summary.integrity}%</b></div>}
      </div>

      <div className="flex flex-col items-center gap-3">
        <button type="button" className="btn primary" onClick={onRetry} disabled={!armed}>
          <RotateCcw size={16} /> {won ? 'Run it again' : 'Retry'}
        </button>
        <button type="button" className="btn" onClick={onBrowse} disabled={!armed}>
          <FolderOpen size={16} /> Browse the portfolio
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
  <div className="screen" role="dialog" aria-modal="true" aria-label="Paused" style={{ background: 'rgba(0,4,1,0.82)' }}>
    <h2>PAUSED</h2>
    <div className="flex flex-col items-center gap-3">
      <button type="button" className="btn primary" onClick={onResume} autoFocus>
        <Play size={16} /> Resume
      </button>
      <button type="button" className="btn" onClick={onRetry}>
        <RotateCcw size={16} /> Restart run
      </button>
      <button type="button" className="btn" onClick={onQuit}>
        <FolderOpen size={16} /> Quit to portfolio
      </button>
    </div>
  </div>
);
