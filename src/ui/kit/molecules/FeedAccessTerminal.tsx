import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { getSimTime } from '@/ui/hooks/useSimClock';
import { getPanelTitle } from '@/ui/config/HudColors';

/**
 * Feed colour grammar (Round 4): green = restored / secure, cyan = info, overclock = green-white
 * #C8FF9E with a ⚡, overdrive = the player's ice white-cyan, hijack = amber-orange #FF9F1A with
 * hazard stripes, crimson = boss / critical. No yellow or gold: yellow is the mitosis enemy's body.
 */
type LogTone = 'green' | 'cyan' | 'overclock' | 'overdrive' | 'hijack' | 'crimson';

interface TacticalLogEntry {
  id: number;
  /** "mm:ss" of SIMULATION time (game clock), so a burst inside one wall-clock instant still reads as a timeline. */
  time: string;
  /** Tenths of a sim second (".4"), drawn smaller so the stamp stays compact. */
  tenths: string;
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
  overclock: {
    tag: 'text-[#C8FF9E]',
    msg: 'text-[#ECFFE0]',
  },
  overdrive: {
    tag: 'text-[#5CF6FF]',
    msg: 'text-[#E8FFFF]',
  },
  hijack: {
    tag: 'text-[#FF9F1A]',
    msg: 'text-[#FFDDB0]',
  },
  crimson: {
    tag: 'text-[#FF5A4F]',
    msg: 'text-[#FFE0DC]',
  },
};

const NO_MARKER: CSSProperties = {};
const TONE_MARKERS: Record<LogTone, CSSProperties> = {
  green: NO_MARKER,
  cyan: NO_MARKER,
  overclock: { background: '#C8FF9E', boxShadow: '0 0 4px rgba(200,255,158,0.8)' },
  overdrive: NO_MARKER,
  hijack: {
    backgroundImage: 'repeating-linear-gradient(-45deg, #FF9F1A 0 2px, #140A00 2px 4px)',
    boxShadow: 'inset 0 0 0 1px rgba(255,159,26,0.9)',
  },
  crimson: NO_MARKER,
};

/** Sim seconds -> { time: "mm:ss", tenths: ".s" } (floored, never rounded up into the next second). */
const formatSimStamp = (simSec: number): { time: string; tenths: string } => {
  const deci = Math.max(0, Math.floor(simSec * 10 + 1e-6));
  const totalSec = Math.floor(deci / 10);
  const mins = Math.floor(totalSec / 60) % 100;
  const secs = totalSec % 60;
  return {
    time: `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`,
    tenths: `.${deci % 10}`,
  };
};

/** Kernel bring-up lines, stamped on the sim clock's first second (before the arena goes live). */
const INITIAL_LOGS: TacticalLogEntry[] = [
  { id: 1, time: '00:00', tenths: '.0', tag: '[OK]', message: 'KERNEL_FIREWALL // ONLINE', tone: 'green', count: 1 },
  { id: 2, time: '00:00', tenths: '.2', tag: '[SYS]', message: 'DAEMON_WATCHDOG // ARMED', tone: 'cyan', count: 1 },
  { id: 3, time: '00:00', tenths: '.4', tag: '[OK]', message: 'PANEL_MATRIX // 5/5 NODES MOUNTED', tone: 'green', count: 1 },
  { id: 4, time: '00:00', tenths: '.6', tag: '[NET]', message: 'SECTOR_01_UPLINK // SYNCED', tone: 'green', count: 1 },
  { id: 5, time: '00:00', tenths: '.8', tag: '[SYS]', message: 'THREAT_SCAN // PERIMETER ARMED', tone: 'cyan', count: 1 },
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
    tenths: entry.tenths,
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

  useEffect(() => {
    const pushEntry = (tag: string, message: string, tone: LogTone) => {
      const normalizedMessage = message.trim();
      if (!normalizedMessage) return;

      // SIM time (TimeSystem.elapsedTime), not Date.now(): events are stamped when they happened in
      // game time, so they stay a readable timeline under hit-stop, pauses and fixed-step stepping.
      const stamp = formatSimStamp(getSimTime());
      const entry: TacticalLogEntry = {
        id: nextIdRef.current++,
        time: stamp.time,
        tenths: stamp.tenths,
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
        pushEntry('[BOS]', phaseLabel, 'crimson');
      }),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () => {
        pushEntry('[OK]', 'OVERLORD_CORE DESTROYED // KERNEL SECURED', 'green');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        pushEntry('[HJK]', `${getPanelTitle(p.id)} HIJACKED // DRAIN`, 'hijack');
      }),
      // The resolution of a hijack (leech killed, overclock purge, sector climax) is its own line,
      // so "hijacked" and "overclocked" on one panel never read as two simultaneous states.
      GameEventBus.subscribe(GameEvents.PANEL_PURGED, (p) => {
        pushEntry('[OK]', `${getPanelTitle(p.id)} // HIJACK SEVERED`, 'green');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => {
        const buff = (p.buffLabel || '').trim().toUpperCase();
        pushEntry('[OVC]', `⚡ ${getPanelTitle(p.id)} OVERCLOCKED${buff ? ` // ${buff}` : ''}`, 'overclock');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        pushEntry('[ERR]', `${getPanelTitle(p.id)} // OFFLINE`, 'crimson');
      }),
      GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        pushEntry('[OK]', `${getPanelTitle(p.id)} // REBOOTED`, 'green');
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, (p) => {
        const label = (p.label || 'SECTOR CLIMAX // HULL & PANELS RESTORED').replace(/^\s*\[[A-Z]+\]\s*/, '');
        pushEntry('[SYS]', label.toUpperCase(), 'green');
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        pushEntry('[OVR]', 'OVERDRIVE ENGAGED // HYPER-CYCLE', 'overdrive');
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_DIED, () => {
        pushEntry('[ERR]', 'PILOT DOWN // HOVER CORE TO REBOOT', 'crimson');
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_REVIVED, () => {
        pushEntry('[OK]', 'PILOT REBOOTED // HULL ONLINE', 'green');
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
        // No filter/transform while live: the exempt log below must not be trapped in a stacking context
        'w-full h-full flex items-stretch p-1 transition-opacity duration-500',
        isDestroyed ? 'opacity-10 pointer-events-none blur-sm grayscale' : 'opacity-100'
      )}
    >
      {/* COMBAT-EXEMPT readout block (live kernel feed + its terminal button): it sits above the combat
          scrim on near-opaque plates, so the event timeline stays fully readable over the arena. */}
      <div
        data-combat-exempt=""
        className="relative flex items-stretch gap-3 bg-[#030605]/[0.94] p-2.5 w-full min-h-0 border border-primary-green-dim/30 marching-ants [--ant-color:rgba(27,185,48,0.32)]"
      >
        {/* Live tactical combat & OS event log, stamped on the SIM clock */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Live tactical OS event log"
          className="relative flex-1 min-w-0 min-h-0 flex flex-col rounded-[2px] bg-[#020504]/[0.96] border border-primary-green-dim/45 shadow-[0_0_0_1px_rgba(0,0,0,0.85)] px-3 py-2 font-tech"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-primary-green-dim/30 pb-1.5 mb-1.5 text-[11px] font-bold tracking-[0.2em] text-primary-green-light uppercase">
            <span className="inline-flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#78F654] animate-pulse shadow-[0_0_6px_#78F654]" />
              LIVE_KERNEL_FEED
            </span>
            <span className="text-gray-300">SIM_CLOCK // SYNC_OK</span>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col gap-[3px] justify-end meso-hud-text-shadow">
            {logs.map((entry, idx) => {
              const colors = TONE_CLASSES[entry.tone];
              const isLatest = idx === logs.length - 1;
              return (
                <div
                  key={entry.id}
                  className={clsx(
                    'flex shrink-0 items-center gap-2 text-[12.5px] leading-[17px] tracking-[0.04em] min-w-0',
                    !isLatest && 'opacity-[0.88]'
                  )}
                >
                  <span className="shrink-0 tabular-nums text-[11.5px] text-gray-300">
                    {entry.time}
                    <span className="text-[10.5px] text-gray-400">{entry.tenths}</span>
                  </span>
                  {/* Tone marker slot (keeps tags aligned): hijack = amber-orange diagonal hazard
                      stripes (same grammar as the hijacked panel frame / pip); overclock = green-white. */}
                  <span
                    aria-hidden="true"
                    className="w-[5px] h-[13px] shrink-0 -mr-1"
                    style={TONE_MARKERS[entry.tone]}
                  />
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
          className="group shrink-0 w-[250px] flex flex-col items-center justify-center gap-1.5 border border-primary-green-dim/60 bg-[#020403]/90 text-primary-green-light font-header font-black tracking-[0.16em] uppercase transition-all duration-300 hover:border-primary-green-light hover:text-white hover:shadow-[0_0_20px_rgba(120,246,84,0.3)] hover:bg-primary-green/10 relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
        >
          <span className="relative z-10 text-[14px] tracking-[0.12em] whitespace-nowrap group-hover:translate-x-1 transition-transform duration-300 inline-block">
            [ ACCESS_TERMINAL ]
          </span>
          <span className="relative z-10 font-tech font-bold text-[11px] tracking-[0.18em] text-gray-300 group-hover:text-primary-green-light normal-case">
            OPEN FULL LOG FEED
          </span>
        </button>
      </div>
    </div>
  );
};
