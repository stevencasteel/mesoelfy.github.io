import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

type LogTone = 'green' | 'cyan' | 'amber' | 'crimson';

interface TacticalLogEntry {
  id: number;
  time: string;
  tag: string;
  message: string;
  tone: LogTone;
}

const MAX_LOG_LINES = 4;

const TONE_CLASSES: Record<LogTone, { tag: string; msg: string }> = {
  green: {
    tag: 'text-[#78F654]',
    msg: 'text-[#C8FACC]',
  },
  cyan: {
    tag: 'text-[#00F0FF]',
    msg: 'text-[#C7F9FF]',
  },
  amber: {
    tag: 'text-[#FFD700]',
    msg: 'text-[#FFF1B5]',
  },
  crimson: {
    tag: 'text-[#FF3366]',
    msg: 'text-[#FFD6E0]',
  },
};

const formatTimestamp = (elapsedSec: number): string => {
  const mins = Math.floor(elapsedSec / 60)
    .toString()
    .padStart(2, '0');
  const secs = Math.floor(elapsedSec % 60)
    .toString()
    .padStart(2, '0');
  return `${mins}:${secs}`;
};

const INITIAL_LOGS: TacticalLogEntry[] = [
  {
    id: 1,
    time: '00:00',
    tag: '[OK]',
    message: 'KERNEL_FIREWALL // ONLINE',
    tone: 'green',
  },
  {
    id: 2,
    time: '00:01',
    tag: '[SYS]',
    message: 'DAEMON_WATCHDOG // ARMED',
    tone: 'cyan',
  },
  {
    id: 3,
    time: '00:02',
    tag: '[NET]',
    message: 'SECTOR_01_UPLINK // SYNCED',
    tone: 'green',
  },
];

export const FeedAccessTerminal = () => {
  const openModal = useStore((s) => s.openModal);
  const panelState = useGameStore((state) => state.panels[PanelId.FEED]);
  const isDestroyed = panelState ? panelState.isDestroyed : false;

  const [logs, setLogs] = useState<TacticalLogEntry[]>(INITIAL_LOGS);
  const nextIdRef = useRef<number>(INITIAL_LOGS.length + 1);
  const mountTimeRef = useRef<number>(0);
  const lastEntryRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  useEffect(() => {
    mountTimeRef.current = Date.now();

    const pushEntry = (tag: string, message: string, tone: LogTone) => {
      const normalizedMessage = message.trim();
      if (!normalizedMessage) return;

      const now = Date.now();
      const text = `${tag} ${normalizedMessage}`;
      const prevEntry = lastEntryRef.current;
      const isDuplicateBurst = prevEntry.text === text && now - prevEntry.at < 800;
      const isDuplicateBoss = prevEntry.text === text && tag === '[BOS]';
      if (isDuplicateBurst || isDuplicateBoss) {
        return;
      }
      lastEntryRef.current = { text, at: now };

      const elapsedSec = Math.max(0, Math.floor((now - mountTimeRef.current) / 1000));
      const entry: TacticalLogEntry = {
        id: nextIdRef.current++,
        time: formatTimestamp(elapsedSec),
        tag,
        message: normalizedMessage,
        tone,
      };
      setLogs((prev) => {
        const latest = prev[prev.length - 1];
        if (latest && `${latest.tag} ${latest.message}` === text && tag === '[BOS]') {
          return prev;
        }
        return [...prev.slice(-(MAX_LOG_LINES - 1)), entry];
      });
    };

    const unsubs = [
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        pushEntry(
          '[SEC]',
          `S0${p.sector} ${p.label.toUpperCase()} // ${p.modifierLabel.toUpperCase()}`,
          'cyan'
        );
      }),
      GameEventBus.subscribe(GameEvents.BOSS_SPAWNED, (p) => {
        pushEntry(
          '[BOS]',
          `SECTOR_0${p.sector} WARDEN // HP:${Math.round(p.maxHp)}`,
          'crimson'
        );
      }),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        const phaseLabel = (p.label || `PHASE ${p.phase}`).trim().toUpperCase();
        pushEntry('[BOS]', phaseLabel, 'amber');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        pushEntry('[WRN]', `${p.id.toUpperCase()} HIJACKED // DRAIN`, 'crimson');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => {
        pushEntry('[OVC]', `${p.id.toUpperCase()} // ${p.buffLabel}`, 'amber');
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, (p) => {
        pushEntry('[OVR]', `OVERDRIVE ENGAGED // ${p.duration}S`, 'amber');
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_DASH, (p) => {
        const suffix = p.clearedBullets > 0 ? `+${p.clearedBullets} CLR` : 'PHASE_SHIFT';
        pushEntry('[THR]', `DASH_BURST // ${suffix}`, 'cyan');
      }),
    ];

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, []);

  return (
    <div
      className={clsx(
        'w-full h-full flex items-center justify-center p-2.5 transition-all duration-500',
        isDestroyed ? 'opacity-10 pointer-events-none blur-sm grayscale' : 'opacity-100 blur-0'
      )}
    >
      <div className="flex flex-col items-stretch justify-center gap-2.5 bg-[#040807]/85 p-3.5 w-full max-w-lg border border-primary-green-dim/25 marching-ants [--ant-color:rgba(27,185,48,0.28)]">
        {/* Live 4-line tactical combat & OS event log */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Live tactical OS event log"
          className="w-full rounded-[2px] bg-black/80 border border-primary-green-dim/30 px-2.5 py-2 font-mono"
        >
          <div className="flex items-center justify-between border-b border-primary-green-dim/20 pb-1 mb-1.5 text-[8.5px] tracking-[0.18em] text-primary-green-dim uppercase">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#78F654] animate-pulse shadow-[0_0_6px_#78F654]" />
              LIVE_KERNEL_FEED
            </span>
            <span className="text-[#78F654]/80">SYNC_OK</span>
          </div>
          <div className="flex flex-col gap-1 min-h-[58px] justify-end">
            {logs.map((entry, idx) => {
              const colors = TONE_CLASSES[entry.tone];
              const isLatest = idx === logs.length - 1;
              return (
                <div
                  key={entry.id}
                  className={clsx(
                    'flex items-center gap-1.5 text-[10px] leading-tight tracking-wide truncate transition-opacity',
                    isLatest ? 'opacity-100' : 'opacity-75'
                  )}
                >
                  <span className="text-primary-green-dim/65 text-[9px] shrink-0">{entry.time}</span>
                  <span className={clsx('font-bold shrink-0', colors.tag)}>{entry.tag}</span>
                  <span className={clsx('truncate', colors.msg)}>{entry.message}</span>
                </div>
              );
            })}
          </div>
        </div>

        <button
          onClick={() => {
            AudioSystem.playClick();
            openModal('feed');
          }}
          onMouseEnter={() => AudioSystem.playHover()}
          className="group w-full py-2.5 border border-primary-green-dim/55 bg-black/50 text-primary-green font-header font-black text-base tracking-[0.2em] uppercase transition-all duration-300 hover:border-alert-yellow hover:text-alert-yellow hover:shadow-[0_0_20px_rgba(234,231,71,0.3)] hover:bg-alert-yellow/5 relative overflow-hidden"
        >
          <span className="relative z-10 group-hover:translate-x-1 transition-transform duration-300 inline-block">
            [ ACCESS_TERMINAL ]
          </span>
        </button>
      </div>
    </div>
  );
};

