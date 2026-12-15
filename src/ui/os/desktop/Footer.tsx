import { useEffect, useState, useRef } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { PanelId } from '@/engine/config/PanelConfig';
import { motion } from 'framer-motion';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { clsx } from 'clsx';
import { getSimTime } from '@/ui/hooks/useSimClock';
import { HAZARD_STRIPES, getPanelTitle } from '@/ui/config/HudColors';

const IDLE_MESSAGES = [
  "SYSTEM_MONITORING...", "SCANNING_LATENT_SECTORS...", "ENCRYPTION_ACTIVE...",
  "PACKET_STREAM_STABLE...", "PINGING_NEURAL_NET...", "RENDERING_CONTEXT...",
];

const FALLBACK_LOG_TEXT = "SYSTEM_MONITORING...";

type FooterLogType = 'info' | 'warn' | 'crit' | 'zen' | 'overdrive' | 'restore' | 'hijack' | 'overclock';

/**
 * Ticker priorities. A line holds its slot against LOWER priorities for HOLD_S[priority] seconds of
 * SIMULATION time (pause-aware, in step with fixed-step sim); equal or higher priorities replace it
 * at once, so the ticker always echoes the latest meaningful event.
 *   4 boss spawn / phase / defeat, panel offline, pilot down
 *   3 stage change, sector climax / cleared, hijack, overclock, overdrive, pilot reboot
 *   2 hull hits, purges, reboots
 *   1 panel damage ticks
 *
 * TRUTH RULE (Round 4): every event line carries the condition that made it true (panel offline,
 * panel hijacked, boss in phase N, ...). The condition is re-checked against the GameStream on
 * every tick AND whenever a relevant stream key changes; the moment it stops being true (e.g. an
 * arena restore silently repairs a panel) the line is dropped and the ticker falls back to the most
 * severe condition that IS true right now. Ongoing conditions hold the ticker at their own
 * severity, so a lesser event can never paper over a live hijack / boss phase / offline panel.
 */
const HOLD_S = [0, 1.0, 2.4, 3.6, 4.2];
/** Idle filler only after this many sim-seconds with no event and no ongoing crisis. */
const IDLE_AFTER_S = 9;
const IDLE_ROTATE_S = 4;
const STATUS_HOLD_S = 3;
/** An event whose condition is not yet visible in the stream gets this long (sim s) to show up. */
const VALIDITY_GRACE_S = 0.5;
const TICK_MS = 400;
const NOMINAL_TEXT = '>> ALL PANELS SECURE // SYSTEM_MONITORING...';

const PANEL_IDS: readonly PanelId[] = [PanelId.IDENTITY, PanelId.SOCIAL, PanelId.FEED, PanelId.ART, PanelId.VIDEO];
const HIJACK_KEYS = PANEL_IDS.map((id) => `PANEL_HIJACKED_${id.toUpperCase()}` as StreamKey);
const OVERCLOCK_KEYS = PANEL_IDS.map((id) => `PANEL_OVERCLOCK_${id.toUpperCase()}` as StreamKey);
const DEAD_KEYS = PANEL_IDS.map((id) => `PANEL_DEAD_${id.toUpperCase()}` as StreamKey);
/** Stream keys whose change can make a shown line stale (re-validated immediately). */
const TRUTH_KEYS: readonly StreamKey[] = [
  ...HIJACK_KEYS,
  ...OVERCLOCK_KEYS,
  ...DEAD_KEYS,
  'OVERDRIVE_ACTIVE',
  'BOSS_PHASE',
  'BOSS_MAX_HP',
  'PLAYER_HEALTH',
  'SCENARIO_INDEX',
];

const ROMAN = ['0', 'I', 'II', 'III'];

const safeStream = (key: StreamKey): number => {
  try {
    const v = GameStream.get(key);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
};

const panelKey = (prefix: 'PANEL_HIJACKED_' | 'PANEL_OVERCLOCK_' | 'PANEL_DEAD_', id: string) =>
  `${prefix}${String(id).toUpperCase()}` as StreamKey;

const listPanels = (keys: readonly StreamKey[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < keys.length; i++) if (safeStream(keys[i]) > 0) out.push(getPanelTitle(PANEL_IDS[i]));
  return out;
};

const isPilotDown = () => safeStream('PLAYER_HEALTH') <= 0 && safeStream('PLAYER_MAX_HEALTH') > 0;
const isBossAliveNow = () =>
  safeStream('BOSS_MAX_HP') > 0 && safeStream('BOSS_HP') > 0 && Math.round(safeStream('BOSS_PHASE')) > 0;

interface Ongoing {
  text: string;
  type: FooterLogType;
  /** Ticker priority this condition holds at (most severe first). */
  priority: number;
}

/** The most severe thing that is TRUE right now (null when the arena is calm). */
const describeOngoing = (): Ongoing | null => {
  if (isPilotDown()) {
    return { text: '⚠ PILOT DOWN // HOVER THE IDENTITY_CORE CRYSTAL TO REBOOT', type: 'crit', priority: 4 };
  }
  const offline = listPanels(DEAD_KEYS);
  if (offline.length) {
    return { text: `⚠ OFFLINE: ${offline.join(' + ')} // HOLD CURSOR ON THE PANEL TO REBOOT`, type: 'crit', priority: 4 };
  }
  const hijacked = listPanels(HIJACK_KEYS);
  if (isBossAliveNow()) {
    const bossHp = safeStream('BOSS_HP');
    const bossMax = safeStream('BOSS_MAX_HP');
    const ph = Math.max(1, Math.min(3, Math.round(safeStream('BOSS_PHASE'))));
    const pct = Math.max(0, Math.min(100, Math.floor((bossHp / bossMax) * 100 + 1e-9)));
    return {
      text: `>> OVERLORD_CORE // PHASE ${ROMAN[ph]} // CORE INTEGRITY ${pct}%${hijacked.length ? ` // HIJACKED: ${hijacked.join(' + ')}` : ''}`,
      type: ph >= 3 ? 'crit' : 'warn',
      priority: 4,
    };
  }
  if (hijacked.length) {
    return {
      text: hijacked.length === 1
        ? `⚠ ${hijacked[0]} HIJACKED // LEECH DRAIN // CUT THE TETHER`
        : `⚠ HIJACKED: ${hijacked.join(' + ')} // LEECH DRAIN // CUT THE TETHERS`,
      type: 'hijack',
      priority: 3,
    };
  }
  if (safeStream('OVERDRIVE_ACTIVE') > 0) {
    return { text: '>> OVERDRIVE SURGE // HYPER-CYCLE ONLINE', type: 'overdrive', priority: 3 };
  }
  const overclocked = listPanels(OVERCLOCK_KEYS);
  if (overclocked.length) {
    return { text: `⚡ OVERCLOCK ACTIVE: ${overclocked.join(' + ')}`, type: 'overclock', priority: 2 };
  }
  return null;
};

/** Text colour per line type (crit gets the bright `.meso-crit-text` treatment below). */
const TYPE_CLASS: Record<FooterLogType, string> = {
  info: 'text-primary-green',
  warn: 'text-damage-coral',
  crit: 'meso-crit-text',
  zen: 'text-purple-300 animate-pulse',
  overdrive: 'text-[#EFFFFF] [text-shadow:0_0_8px_rgba(0,240,255,0.85)]',
  restore: 'text-primary-green-light',
  hijack: 'text-[#FFB54D] [text-shadow:0_0_6px_rgba(255,159,26,0.6)]',
  overclock: 'text-overclock-green [text-shadow:0_0_6px_rgba(200,255,158,0.6)]',
};

export const Footer = () => {
  const commitHash = process.env.NEXT_PUBLIC_COMMIT_HASH || 'UNKNOWN';
  const actionsUrl = "https://github.com/mesoelfy/mesoelfy.github.io/actions";
  const systemIntegrity = useGameStore(state => state.systemIntegrity);
  const isZenMode = useGameStore(state => state.isZenMode);

  const isGameOver = systemIntegrity <= 0;
  const isCritical = systemIntegrity < 30;
  const isWarning = systemIntegrity < 60;

  let globalColor = "text-primary-green-dim border-primary-green-dim/30";
  if (isZenMode) globalColor = "text-purple-400 border-purple-500/30";
  else if (isGameOver) globalColor = "text-critical-red border-critical-red/50";
  else if (isCritical) globalColor = "text-critical-red border-critical-red/30";
  else if (isWarning) globalColor = "text-damage-coral border-damage-coral/30";

  const [log, setLog] = useState<{ text: string; type: FooterLogType }>({ text: "SYSTEM_ONLINE", type: 'info' });
  const textRef = useRef(log.text);

  useEffect(() => {
    // Current line's claim on the ticker (sim seconds)
    let curPriority = 0;
    let curT0 = -1;
    let curHold = 0;
    /** Condition behind the current EVENT line (null for status / filler lines). */
    let curValid: (() => boolean) | null = null;
    /** True once the condition has been observed true at least once. */
    let curSeenTrue = false;
    /** The current line is a live status echo (describeOngoing) rather than an event. */
    let curIsStatus = false;
    /** The line on screen came from an event (its condition is re-checked until it is replaced). */
    let curIsEvent = false;
    let lastEventT = getSimTime();
    let lastFillerT = -Infinity;
    let lastStampT = lastEventT;
    /** 'gameover' / 'zen' pin the ticker until that state ends. */
    let pinned: 'gameover' | 'zen' | null = null;

    /** Type of the line on screen (alarm lines are dropped outright on a panel reset). */
    let curType: FooterLogType = 'info';

    const show = (text: string, type: FooterLogType) => {
      textRef.current = text;
      curType = type;
      setLog((prev) => (prev.text === text && prev.type === type ? prev : { text, type }));
    };

    const release = () => {
      curPriority = 0;
      curT0 = -1;
      curHold = 0;
      curValid = null;
      curSeenTrue = false;
      curIsStatus = false;
      curIsEvent = false;
    };

    /** Guard against the sim clock being reset (new session): never hold on a stale timestamp. */
    const nowSim = () => {
      const now = getSimTime();
      if (now < lastStampT) {
        release();
        lastEventT = now;
        lastFillerT = -Infinity;
      }
      lastStampT = now;
      return now;
    };

    const isCombatActive = () => {
      const state = useGameStore.getState();
      return !state.isZenMode && state.systemIntegrity > 0;
    };

    /** Is the current event line's condition still true? (with a short grace before first sighting) */
    const currentStillTrue = (now: number): boolean => {
      if (!curValid) return true;
      let ok = false;
      try {
        ok = curValid();
      } catch {
        ok = false;
      }
      if (ok) {
        curSeenTrue = true;
        return true;
      }
      return !curSeenTrue && now >= curT0 && now - curT0 < VALIDITY_GRACE_S;
    };

    const showStatus = (now: number, ongoing: Ongoing) => {
      curPriority = ongoing.priority;
      curT0 = now;
      curHold = STATUS_HOLD_S;
      curValid = null;
      curSeenTrue = true;
      curIsStatus = true;
      curIsEvent = false;
      show(ongoing.text, ongoing.type);
    };

    const maybeIdle = (now: number) => {
      if (now - lastEventT >= IDLE_AFTER_S && now - lastFillerT >= IDLE_ROTATE_S) {
        lastFillerT = now;
        release();
        show(IDLE_MESSAGES[Math.floor(Math.random() * IDLE_MESSAGES.length)] || FALLBACK_LOG_TEXT, 'info');
      }
    };

    /** Shown when the line on screen stopped being true and nothing else is live. */
    const showNominal = (now: number) => {
      release();
      lastFillerT = now;
      show(NOMINAL_TEXT, 'info');
    };

    /**
     * Re-validate what the ticker shows against the stream. Runs on every tick and on every
     * relevant stream change, so a stale line never survives into a frame.
     */
    const evaluate = () => {
      if (pinned || !isCombatActive()) return;
      const now = nowSim();
      const ongoing = describeOngoing();

      if (curIsEvent) {
        const truthy = currentStillTrue(now);
        const held = curT0 >= 0 && now >= curT0 && now - curT0 < curHold;
        if (truthy && held) {
          // A live, still-true event line yields only to a MORE severe live condition
          if (ongoing && ongoing.priority > curPriority) showStatus(now, ongoing);
          return;
        }
        if (truthy && !ongoing) {
          // Hold spent but still true and nothing else live: keep echoing it, claim nothing
          curPriority = 0;
          maybeIdle(now);
          return;
        }
        // Spent while a condition is live, or no longer true at all
        if (ongoing) showStatus(now, ongoing);
        else showNominal(now);
        return;
      }

      if (ongoing) {
        if (curIsStatus && textRef.current === ongoing.text) {
          // Same status still true: keep it up without re-animating
          curPriority = ongoing.priority;
          curT0 = now;
          curHold = STATUS_HOLD_S;
        } else {
          showStatus(now, ongoing);
        }
        return;
      }

      if (curIsStatus) {
        // The crisis it described is over: say so instead of leaving a stale alarm up
        showNominal(now);
        return;
      }

      maybeIdle(now);
    };

    const push = (
      text: string,
      type: FooterLogType,
      priority: number,
      valid: (() => boolean) | null = null,
      hold: number = HOLD_S[priority] ?? 1
    ) => {
      if (pinned) return;
      const now = nowSim();
      lastEventT = now;
      // A still-true line of higher priority keeps its slot
      if (curT0 >= 0 && priority < curPriority && now >= curT0 && now - curT0 < curHold && currentStillTrue(now)) return;
      // Never show an event over a MORE severe condition that is live right now
      const ongoing = describeOngoing();
      if (ongoing && ongoing.priority > priority) {
        if (!(curIsStatus && textRef.current === ongoing.text)) showStatus(now, ongoing);
        return;
      }
      curPriority = priority;
      curT0 = now;
      curHold = hold;
      curValid = valid;
      curSeenTrue = false;
      curIsStatus = false;
      curIsEvent = true;
      if (valid) {
        try {
          curSeenTrue = valid();
        } catch {
          curSeenTrue = false;
        }
      }
      show(text, type);
    };

    const panelDead = (id: string) => () => safeStream(panelKey('PANEL_DEAD_', id)) > 0;
    const panelAlive = (id: string) => () => safeStream(panelKey('PANEL_DEAD_', id)) <= 0;
    const panelHijacked = (id: string) => () => safeStream(panelKey('PANEL_HIJACKED_', id)) > 0;
    const panelFree = (id: string) => () => safeStream(panelKey('PANEL_HIJACKED_', id)) <= 0;
    const panelOverclocked = (id: string) => () =>
      safeStream(panelKey('PANEL_OVERCLOCK_', id)) > 0 && safeStream(panelKey('PANEL_HIJACKED_', id)) <= 0;

    const unsubs = [
      GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ALERT: ${getPanelTitle(p.id)} TAKING DAMAGE`, 'warn', 1, panelAlive(p.id));
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => {
        if (!isCombatActive()) return;
        push('>> WARNING: HULL BREACH DETECTED', 'warn', 2, () => !isPilotDown());
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_DIED, () => {
        if (!isCombatActive()) return;
        push('⚠ PILOT DOWN // HOVER THE IDENTITY_CORE CRYSTAL TO REBOOT', 'crit', 4, isPilotDown);
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_REVIVED, () => {
        if (!isCombatActive()) return;
        push('>> PILOT REBOOTED // HULL ONLINE', 'restore', 3, () => !isPilotDown());
      }),
      GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        if (!isCombatActive()) return;
        push(`⚠ CRITICAL: ${getPanelTitle(p.id)} OFFLINE ⚠`, 'crit', 4, panelDead(p.id));
      }),
      GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ${getPanelTitle(p.id)} REBOOTED // LINK RESTORED`, 'restore', 2, panelAlive(p.id));
      }),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        if (!isCombatActive()) return;
        push(`⚠ ${getPanelTitle(p.id)} HIJACKED // LEECH DRAIN // CUT THE TETHER`, 'hijack', 3, panelHijacked(p.id));
      }),
      GameEventBus.subscribe(GameEvents.PANEL_PURGED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ${getPanelTitle(p.id)} PURGED // HIJACK SEVERED`, 'restore', 2, panelFree(p.id));
      }),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => {
        if (!isCombatActive()) return;
        const buff = (p.buffLabel || '').trim().toUpperCase();
        push(`⚡ ${getPanelTitle(p.id)} OVERCLOCKED${buff ? ` // ${buff}` : ''}`, 'overclock', 3, panelOverclocked(p.id));
      }),
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        if (!isCombatActive()) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        const label = p.id === 'BOSS_OVERLORD'
            ? 'KERNEL BREACH // OVERLORD_CORE'
            : p.label.replace(/[⚠️]/g, '').trim().toUpperCase();
        const modifier = p.modifierLabel.trim().toUpperCase();
        const stageIndex = p.index;
        // A new stage re-baselines the ticker: alerts from the previous stage cannot hold over it
        release();
        // "SEC-01 // BREACH 01 // MEMORY_LEAK_SWARM // +25% XP GAIN" (no redundant "BREACH: BREACH")
        push(
          `>> ${sectorTag} // ${label}${modifier ? ` // ${modifier}` : ''}`,
          p.id === 'BOSS_OVERLORD' ? 'crit' : 'info',
          3,
          () => Math.round(safeStream('SCENARIO_INDEX')) === stageIndex
        );
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, (p) => {
        if (!isCombatActive()) return;
        const label = (p?.label || '[SYS] SECTOR CLIMAX // HULL & PANELS RESTORED').trim().toUpperCase();
        const stageIndex = Math.round(safeStream('SCENARIO_INDEX'));
        push(`>> ${label}`, 'restore', 3, () => Math.round(safeStream('SCENARIO_INDEX')) === stageIndex && listPanels(DEAD_KEYS).length === 0);
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLEARED, () => {
        if (!isCombatActive()) return;
        push('>> SECTOR PURGED // +2 UPGRADE POINTS // NEXT BREACH INBOUND', 'restore', 3, () => !isBossAliveNow());
      }),
      GameEventBus.subscribe(GameEvents.BOSS_SPAWNED, (p) => {
        if (!isCombatActive()) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        push(`>> KERNEL BREACH: ${p.name || 'OVERLORD_CORE'} DETECTED [${sectorTag} // HP:${Math.round(p.maxHp)}]`, 'crit', 4, isBossAliveNow);
      }),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        if (!isCombatActive()) return;
        const label = (p.label || `PHASE ${p.phase}`).trim().toUpperCase();
        const phase = Math.round(p.phase);
        push(
          p.phase <= 1 ? `>> OVERLORD_CORE ENGAGED: ${label}` : `>> OVERLORD_CORE ESCALATION: ${label}`,
          p.phase >= 3 ? 'crit' : 'warn',
          4,
          () => isBossAliveNow() && Math.round(safeStream('BOSS_PHASE')) === phase
        );
      }),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () => {
        if (!isCombatActive()) return;
        push('>> OVERLORD_CORE DESTROYED // KERNEL SECURED', 'restore', 4, () => !isBossAliveNow());
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        if (!isCombatActive()) return;
        // No seconds here: the stage band chip is the single live overdrive countdown
        push('>> OVERDRIVE SURGE ENGAGED // HYPER-CYCLE ONLINE', 'overdrive', 3, () => safeStream('OVERDRIVE_ACTIVE') > 0);
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ENDED, () => {
        if (!isCombatActive()) return;
        push('>> OVERDRIVE SPENT // CORE RECHARGING', 'info', 2, () => safeStream('OVERDRIVE_ACTIVE') <= 0);
      }),
      // Core's explicit restore (arena restore / sector climax): panels are whole again, so no
      // offline / hijack / damage alarm may survive it, even for a single frame.
      GameEventBus.subscribe(GameEvents.PANELS_RESET, (p) => {
        if (pinned || !isCombatActive()) return;
        const alarm = curType === 'crit' || curType === 'hijack' || curType === 'warn';
        if (!alarm && !curIsStatus) {
          evaluate();
          return;
        }
        const now = nowSim();
        const ongoing = describeOngoing();
        if (ongoing) {
          showStatus(now, ongoing);
        } else {
          release();
          lastFillerT = now;
          show(p?.reason === 'SECTOR_CLIMAX' ? '>> HULL & PANELS RESTORED // ALL PANELS SECURE' : NOMINAL_TEXT, p?.reason === 'SECTOR_CLIMAX' ? 'restore' : 'info');
        }
      }),
      GameEventBus.subscribe(GameEvents.GAME_OVER, () => {
        show('⚠ SYSTEM FAILURE // CONNECTION LOST ⚠', 'crit');
        pinned = 'gameover';
      }),
      GameEventBus.subscribe(GameEvents.ZEN_MODE_ENABLED, () => {
        show('∞ ZEN MODE ACTIVE // STRESS DISSOLVING...', 'zen');
        pinned = 'zen';
      }),
      // Truth: any stream change that can falsify the shown line re-validates it immediately
      ...TRUTH_KEYS.map((key) => GameStream.subscribe(key, () => evaluate())),
    ];

    // Ticker: once event lines expire (or stop being true), echo what is STILL happening (pilot
    // down, offline panels, boss phase, hijack, overdrive, overclock); idle filler only after a
    // genuinely calm stretch. Everything is judged in sim time, so a paused or frozen simulation
    // never drifts into filler.
    const interval = setInterval(() => {
      const state = useGameStore.getState();
      if (pinned === 'gameover' && state.systemIntegrity > 0 && !state.isZenMode) pinned = null;
      if (pinned === 'zen' && !state.isZenMode) pinned = null;
      evaluate();
    }, TICK_MS);

    return () => {
      unsubs.forEach((u) => u());
      clearInterval(interval);
    };
  }, []);

  const displayText = log.text.trim() || FALLBACK_LOG_TEXT;
  const isCritLine = !isZenMode && (isGameOver || log.type === 'crit');
  const lineClass = isZenMode ? TYPE_CLASS.zen : isCritLine ? TYPE_CLASS.crit : TYPE_CLASS[log.type];

  return (
    <footer className={clsx("w-full h-8 border-t bg-black flex items-center justify-between px-4 z-[85] shrink-0 text-[12px] font-tech overflow-hidden transition-colors duration-[2000ms]", globalColor)}>
      <div className="flex-1 flex items-center gap-2 overflow-hidden mr-4 min-w-0">
        <span className="shrink-0 font-bold">LOG:</span>
        {log.type === 'hijack' && !isCritLine && !isZenMode && (
          // Hijack lines carry the hijack hazard stripes, so they can never read as a plain warning
          <span aria-hidden="true" className="shrink-0 w-4 h-3 rounded-[1px] meso-hazard-march" style={{ backgroundImage: HAZARD_STRIPES(1, 3) }} />
        )}
        <motion.span
          key={displayText}
          initial={{ opacity: 0.45, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className={clsx(
            "whitespace-nowrap font-bold tracking-wider truncate min-w-0",
            isCritLine && "px-2 py-[2px] rounded-[2px] bg-[#FF3B30]/25 border border-[#FF3B30]/80",
            lineClass
          )}
          data-log-type={isCritLine ? 'crit' : log.type}
        >
          {displayText}
        </motion.span>
      </div>
      <div className="flex items-center gap-2 shrink-0 opacity-50 hover:opacity-100 transition-opacity">
        <span>VER:</span>
        <a
            href={actionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-white transition-colors duration-200 decoration-dashed underline underline-offset-2"
        >
            {commitHash}
        </a>
      </div>
    </footer>
  );
};
