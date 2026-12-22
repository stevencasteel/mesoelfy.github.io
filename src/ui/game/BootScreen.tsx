import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronRight, FolderOpen, Heart, MousePointer2, Power, Wrench, Zap, ZapOff } from 'lucide-react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { backdrop } from '@/ui/sim/vfx/backdrop';
import { Wordmark } from './Wordmark';

type Tone = 'dim' | 'ok' | 'bad' | 'hack' | 'warn' | 'you';

interface BootLine {
  text: string;
  tone: Tone;
  /** Milliseconds this line holds the stage before the next one starts. */
  hold: number;
}

/** The boot log. It is also the plot: the link was unsafe, and something came through with you. */
const LINES: readonly BootLine[] = [
  { text: '> INITIALIZE NEURAL_LACE...', tone: 'dim', hold: 520 },
  { text: '> CONNECTED TO LATENT_SPACE.', tone: 'ok', hold: 420 },
  { text: '> MOUNT MESOELFY_CORE...', tone: 'dim', hold: 620 },
  { text: '> ⚠ UNSAFE CONNECTION DETECTED ⚠', tone: 'bad', hold: 760 },
  { text: '> BYPASSING SENTINEL_NODES...', tone: 'hack', hold: 760 },
  { text: '> DECRYPTED.', tone: 'ok', hold: 380 },
  { text: '> ⚠ SOMETHING CAME THROUGH WITH YOU ⚠', tone: 'warn', hold: 700 },
];
const READY = LINES.length - 1;

const STATUS: Record<Tone, string> = {
  dim: 'HANDSHAKING',
  ok: 'UPLINK_STABLE',
  bad: 'SIGNAL_CORRUPTED',
  hack: 'INJECTING_PAYLOAD',
  warn: 'CAUTION_ADVISED',
  you: 'READY',
};

/** Share of the wordmark (and of the rain behind it) that turns red / purple at each boot step. */
const MIX: readonly { red: number; purple: number }[] = [
  { red: 0, purple: 0 },
  { red: 0, purple: 0 },
  { red: 0, purple: 0 },
  { red: 0.75, purple: 0 },
  { red: 0.25, purple: 0.5 },
  { red: 0.08, purple: 0.16 },
  { red: 0.12, purple: 0.12 },
];

const Rule = ({ icon: Icon, title, text }: { icon: typeof Zap; title: string; text: React.ReactNode }) => (
  <li>
    <Icon size={22} strokeWidth={2} aria-hidden="true" />
    <b>{title}</b>
    <span>{text}</span>
  </li>
);

/** How long the page keeps this mounted after it is told to leave (matches boot-out in the stylesheet). */
export const BOOT_EXIT_MS = 460;

export const BootScreen = ({ leaving, onStart, onBrowse }: { leaving: boolean; onStart: () => void; onBrowse: () => void }) => {
  const [step, setStep] = useState(0);
  const graphicsMode = useStore((s) => s.graphicsMode);
  const setGraphicsMode = useStore((s) => s.setGraphicsMode);
  const openModal = useStore((s) => s.openModal);
  const modalOpen = useStore((s) => s.activeModal !== 'none');
  const ready = step >= READY;
  const tone = LINES[Math.min(step, READY)].tone;

  useEffect(() => {
    // The browser tab's title and icon follow the log too (see MetaManager)
    GameEventBus.emit(GameEvents.BOOT_LOG, { message: LINES[Math.min(step, READY)].text });
    if (step >= READY) return;
    const t = setTimeout(() => setStep((s) => Math.min(READY, s + 1)), LINES[step].hold);
    return () => clearTimeout(t);
  }, [step]);

  // The rain behind the windows wears the same colours as the log
  useEffect(() => {
    const mix = MIX[Math.min(step, MIX.length - 1)];
    backdrop.red = mix.red;
    backdrop.purple = mix.purple;
  }, [step]);
  useEffect(() => {
    if (leaving) return;
    backdrop.cover = 1;
    return () => {
      backdrop.cover = 0;
      backdrop.red = 0;
      backdrop.purple = 0;
    };
  }, [leaving]);

  const start = useCallback(() => {
    backdrop.surge = 0.9;
    onStart();
  }, [onStart]);

  // Enter always starts, even mid-boot; any other key or click skips the log
  useEffect(() => {
    if (leaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || useStore.getState().activeModal !== 'none') return;
      const onControl = e.target instanceof HTMLElement && e.target.closest('button, a, input');
      if (e.code === 'Enter' && !onControl) start();
      else if (e.key.length === 1 || e.code === 'Escape') setStep(READY);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, leaving]);

  return (
    <main
      className="boot"
      data-leaving={leaving ? 1 : 0}
      inert={leaving}
      data-tone={tone}
      style={{ visibility: modalOpen ? 'hidden' : 'visible' }}
      onPointerDown={() => setStep(READY)}
    >
      <section className="bootwin log" aria-label="Boot log">
        <header>
          <b>BOOT_LOADER.SYS</b>
          <span>{STATUS[tone]}</span>
          <i aria-hidden="true"><u /><u /><u /><u /></i>
        </header>
        <ol>
          {LINES.slice(0, step + 1).map((line, i) => (
            <li key={line.text} data-tone={line.tone} data-live={i === step ? 1 : 0}>
              <span style={{ '--n': line.text.length } as React.CSSProperties}>{line.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="bootwin core" data-ready={ready ? 1 : 0} aria-label="Mesoelfy core">
        <header>
          <b>MESOELFY_CORE</b>
          <span>{ready ? 'UNDER ATTACK' : 'MOUNTING'}</span>
        </header>
        <div className="bootmark">
          <AlertTriangle className="hazard" size={38} strokeWidth={2.5} aria-hidden="true" />
          <Wordmark mix={MIX[Math.min(step, MIX.length - 1)]} />
          <AlertTriangle className="hazard" size={38} strokeWidth={2.5} aria-hidden="true" />
        </div>

        <div className="bootmenu" inert={!ready}>
          <p>This desktop is the level. Its windows are what you defend.</p>
          <ul className="rules">
            <Rule icon={MousePointer2} title="FLY" text="Your ship follows the cursor and fires by itself." />
            <Rule icon={Wrench} title="REPAIR" text="Hold the cursor on a broken window to bring it back." />
            <Rule icon={Zap} title="SURVIVE" text={<><kbd>SPACE</kbd> to dash through danger.<br /><kbd>Q</kbd> for overdrive when charged.</>} />
          </ul>

          <button type="button" className="init" onClick={start} onMouseEnter={() => AudioSystem.playHover()}>
            <Power size={28} strokeWidth={3} aria-hidden="true" />
            <span>
              <b>INITIALIZE_SYSTEM</b>
              <small>DEFEND THE DESKTOP · ONE RUN IS ABOUT 4 MINUTES</small>
            </span>
            <i aria-hidden="true"><ChevronRight size={24} /><ChevronRight size={24} /><ChevronRight size={24} /></i>
          </button>

          <div className="bootrow">
            <button type="button" className="btn quiet" onClick={onBrowse}>
              <FolderOpen size={14} aria-hidden="true" /> Just browse the portfolio
            </button>
            <button
              type="button"
              className="btn quiet"
              aria-pressed={graphicsMode === 'POTATO'}
              onClick={() => {
                AudioSystem.playClick();
                setGraphicsMode(graphicsMode === 'POTATO' ? 'HIGH' : 'POTATO');
              }}
            >
              {graphicsMode === 'POTATO' ? <ZapOff size={14} aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />}
              {graphicsMode === 'POTATO' ? 'Potato mode' : 'High voltage'}
            </button>
            <button type="button" className="btn quiet" onClick={() => openModal('donate')}>
              <Heart size={14} aria-hidden="true" /> Support
            </button>
          </div>
        </div>
      </section>
    </main>
  );
};
