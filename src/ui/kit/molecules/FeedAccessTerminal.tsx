import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';

/** gold = overclock/overdrive/boss phase, hijack = amber #FFB000 (same as hijacked panels), crimson = red. */
type LogTone = 'green' | 'cyan' | 'amber' | 'hijack' | 'crimson';

interface TacticalLogEntry {
  id: number;
  time: string;
  tag: string;
  message: string;
  tone: LogTone;
  /** How many times this exact line fired in a row / within the visible window. */
  count: number;
}

const MAX_LOG_LINES = 6;

const TONE_CLASSES: Record<LogTone, { tag: string; msg: string }> = {
  green: {
    tag: 'text-[#78F654]',
    msg: 'text-[#D4FBD0]',
  },
  cyan: {
    tag: 'text-[#00F0FF]',
    msg: 'text-[#D2FAFF]',
  },
  amber: {
    tag: 'text-[#FFD700]',
    msg: 'text-[#FFF3C4]',
  },
  hijack: {
    tag: 'text-[#FFB000]',
    msg: 'text-[#FFE7B8]',
  },
  crimson: {
    tag: 'text-[#FF5A4F]',
    msg: 'text-[#FFE0DC]',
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
  { id: 1, time: '00:00', tag: '[OK]', message: 'KERNEL_FIREWALL // ONLINE', tone: 'green', count: 1 },
  { id: 2, time: '00:01', tag: '[SYS]', message: 'DAEMON_WATCHDOG // ARMED', tone: 'cyan', count: 1 },
  { id: 3, time: '00:01', tag: '[OK]', message: 'PANEL_MATRIX // 5/5 NODES MOUNTED', tone: 'green', count: 1 },
  { id: 4, time: '00:02', tag: '[NET]', message: 'SECTOR_01_UPLINK // SYNCED', tone: 'green', count: 1 },
  { id: 5, time: '00:02', tag: '[SYS]', message: 'THREAT_SCAN // PERIMETER ARMED', tone: 'cyan', count: 1 },
];

/**
 * Tags whose lines are rapid-fire, countable actions (a ×N burst counter is meaningful).
 * Everything else is a state announcement (stage entered, panel hijacked/overclocked, boss phase):
 * re-announcing the same state is not a second event, so it refreshes the line instead of
 * printing a misleading "×2".
 */
const COUNTED_TAGS = new Set(['[THR]']);

/**
 * Pure reducer for the rolling feed. Identical lines are never shown twice: a repeat is pulled
 * down to the bottom with a fresh timestamp; only countable actions bump a ×N counter.
 */
const appendLogEntry = (prev: TacticalLogEntry[], entry: TacticalLogEntry, maxLines = MAX_LOG_LINES): TacticalLogEntry[] => {
  const idx = prev.findIndex((e) => e.tag === entry.tag && e.message === entry.message);
  if (idx === -1) return [...prev.slice(-(maxLines - 1)), entry];
  const existing = prev[idx];
  const merged: TacticalLogEntry = {
    ...existing,
    time: entry.time,
    count: COUNTED_TAGS.has(entry.tag) ? existing.count + 1 : existing.count,
  };
  if (idx === prev.length - 1) return [...prev.slice(0, -1), merged];
  return [...prev.slice(0, idx), ...prev.slice(idx + 1), merged];
};

export const FeedAccessTerminal = () => {
  const openModal = useStore((s) => s.openModal);
  const panelState = useGameStore((state) => state.panels[PanelId.FEED]);
  const isDestroyed = panelState ? panelState.isDestroyed : false;

  const [logs, setLogs] = useState<TacticalLogEntry[]>(INITIAL_LOGS);
  const nextIdRef = useRef<number>(INITIAL_LOGS.length + 1);
  const mountTimeRef = useRef<number>(0);

  useEffect(() => {
    mountTimeRef.current = Date.now();

    const pushEntry = (tag: string, message: string, tone: LogTone) => {
      const normalizedMessage = message.trim();
      if (!normalizedMessage) return;

      const elapsedSec = Math.max(0, Math.floor((Date.now() - mountTimeRef.current) / 1000));
      const entry: TacticalLogEntry = {
        id: nextIdRef.current++,
        time: formatTimestamp(elapsedSec),
        tag,
        message: normalizedMessage,
        tone,
        count: 1,
      };
      setLogs((prev) => appendLogEntry(prev, entry));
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
          `SECTOR_0${p.sector} ${p.name || 'OVERLORD_CORE'} // HP:${Math.round(p.maxHp)}`,
          'crimson'
        );
      }),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        const phaseLabel = (p.label || `PHASE ${p.phase}`).trim().toUpperCase();
        pushEntry('[BOS]', phaseLabel, 'amber');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        pushEntry('[WRN]', `${p.id.toUpperCase()} HIJACKED // DRAIN`, 'hijack');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => {
        pushEntry('[OVC]', `${p.id.toUpperCase()} // ${p.buffLabel}`, 'amber');
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, (p) => {
        const label = (p.label || 'SECTOR CLIMAX // HULL & PANELS RESTORED').replace(/^\s*\[[A-Z]+\]\s*/, '');
        pushEntry('[SYS]', label.toUpperCase(), 'green');
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        pushEntry('[OVR]', 'OVERDRIVE ENGAGED // HYPER-CYCLE', 'amber');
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
        'w-full h-full flex items-stretch p-1 transition-all duration-500',
        isDestroyed ? 'opacity-10 pointer-events-none blur-sm grayscale' : 'opacity-100 blur-0'
      )}
    >
      <div className="flex items-stretch gap-3 bg-[#040807]/85 p-2.5 w-full min-h-0 border border-primary-green-dim/30 marching-ants [--ant-color:rgba(27,185,48,0.32)]">
        {/* Live tactical combat & OS event log */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Live tactical OS event log"
          className="flex-1 min-w-0 min-h-0 flex flex-col rounded-[2px] bg-black/85 border border-primary-green-dim/35 px-3 py-2 font-tech"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-primary-green-dim/30 pb-1.5 mb-1.5 text-[11px] font-bold tracking-[0.2em] text-primary-green-light uppercase">
            <span className="inline-flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#78F654] animate-pulse shadow-[0_0_6px_#78F654]" />
              LIVE_KERNEL_FEED
            </span>
            <span className="text-gray-300">SYNC_OK</span>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col gap-[3px] justify-end meso-hud-text-shadow">
            {logs.map((entry, idx) => {
              const colors = TONE_CLASSES[entry.tone];
              const isLatest = idx === logs.length - 1;
              return (
                <div
                  key={entry.id}
                  className={clsx(
                    'flex shrink-0 items-center gap-2 text-[12.5px] leading-[17px] tracking-[0.04em] min-w-0 transition-opacity',
                    isLatest ? 'opacity-100' : 'opacity-85'
                  )}
                >
                  <span className="text-gray-400 text-[11.5px] tabular-nums shrink-0">{entry.time}</span>
                  <span className={clsx('font-bold shrink-0', colors.tag)}>{entry.tag}</span>
                  <span className={clsx('truncate', colors.msg)}>{entry.message}</span>
                  {entry.count > 1 && (
                    <span className={clsx('shrink-0 px-1 text-[11px] font-bold leading-[15px] border border-white/25 bg-white/5 tabular-nums', colors.tag)}>
                      ×{entry.count}
                    </span>
                  )}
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
          className="group shrink-0 w-[250px] flex flex-col items-center justify-center gap-1.5 border border-primary-green-dim/60 bg-black/55 text-primary-green-light font-header font-black tracking-[0.16em] uppercase transition-all duration-300 hover:border-alert-yellow hover:text-alert-yellow hover:shadow-[0_0_20px_rgba(234,231,71,0.3)] hover:bg-alert-yellow/5 relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
        >
          <span className="relative z-10 text-[14px] tracking-[0.12em] whitespace-nowrap group-hover:translate-x-1 transition-transform duration-300 inline-block">
            [ ACCESS_TERMINAL ]
          </span>
          <span className="relative z-10 font-tech font-bold text-[11px] tracking-[0.18em] text-gray-300 group-hover:text-alert-yellow/80 normal-case">
            OPEN FULL LOG FEED
          </span>
        </button>
      </div>
    </div>
  );
};
