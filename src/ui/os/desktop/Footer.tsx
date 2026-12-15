import { useEffect, useState, useRef } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { PanelId } from '@/engine/config/PanelConfig';
import { motion } from 'framer-motion';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { clsx } from 'clsx';
import { getSimTime } from '@/ui/hooks/useSimClock';
import { getPanelTitle } from '@/ui/config/HudColors';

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
 *   2 ongoing-state status lines, hull hits, purges, reboots
 *   1 panel damage ticks
 */
const HOLD_S = [0, 1.0, 2.4, 3.6, 4.2];
/** Idle filler only after this many sim-seconds with no event and no ongoing crisis. */
const IDLE_AFTER_S = 9;
const IDLE_ROTATE_S = 4;
const STATUS_HOLD_S = 3;
const TICK_MS = 400;

const PANEL_IDS: readonly PanelId[] = [PanelId.IDENTITY, PanelId.SOCIAL, PanelId.FEED, PanelId.ART, PanelId.VIDEO];
const HIJACK_KEYS = PANEL_IDS.map((id) => `PANEL_HIJACKED_${id.toUpperCase()}` as StreamKey);
const OVERCLOCK_KEYS = PANEL_IDS.map((id) => `PANEL_OVERCLOCK_${id.toUpperCase()}` as StreamKey);
const DEAD_KEYS = PANEL_IDS.map((id) => `PANEL_DEAD_${id.toUpperCase()}` as StreamKey);

const ROMAN = ['0', 'I', 'II', 'III'];

const safeStream = (key: StreamKey): number => {
  try {
    const v = GameStream.get(key);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
};

const listPanels = (keys: readonly StreamKey[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < keys.length; i++) if (safeStream(keys[i]) > 0) out.push(getPanelTitle(PANEL_IDS[i]));
  return out;
};

/** The most urgent thing that is STILL happening (used once event lines have expired). */
const describeOngoing = (): { text: string; type: FooterLogType } | null => {
  if (safeStream('PLAYER_HEALTH') <= 0 && safeStream('PLAYER_MAX_HEALTH') > 0) {
    return { text: '⚠ PILOT DOWN // HOVER THE IDENTITY_CORE CRYSTAL TO REBOOT', type: 'crit' };
  }
  const bossHp = safeStream('BOSS_HP');
  const bossMax = safeStream('BOSS_MAX_HP');
  const phase = Math.round(safeStream('BOSS_PHASE'));
  const bossAlive = bossMax > 0 && bossHp > 0 && phase > 0;
  const hijacked = listPanels(HIJACK_KEYS);
  if (bossAlive) {
    const ph = Math.max(1, Math.min(3, phase));
    const pct = Math.max(0, Math.min(100, Math.floor((bossHp / bossMax) * 100 + 1e-9)));
    return {
      text: `>> OVERLORD_CORE // PHASE ${ROMAN[ph]} // CORE INTEGRITY ${pct}%${hijacked.length ? ` // HIJACKED: ${hijacked.join(' + ')}` : ''}`,
      type: ph >= 3 ? 'crit' : 'warn',
    };
  }
  if (hijacked.length) {
    return { text: `⚠ HIJACK ACTIVE: ${hijacked.join(' + ')} // LEECH DRAIN // CUT THE TETHER`, type: 'hijack' };
  }
  if (safeStream('OVERDRIVE_ACTIVE') > 0) {
    return { text: '>> OVERDRIVE SURGE // HYPER-CYCLE ONLINE', type: 'overdrive' };
  }
  const offline = listPanels(DEAD_KEYS);
  if (offline.length) {
    return { text: `⚠ OFFLINE: ${offline.join(' + ')} // HOLD CURSOR ON A PANEL TO REBOOT`, type: 'crit' };
  }
  const overclocked = listPanels(OVERCLOCK_KEYS);
  if (overclocked.length) {
    return { text: `⚡ OVERCLOCK ACTIVE: ${overclocked.join(' + ')}`, type: 'overclock' };
  }
  return null;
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
  else if (isWarning) globalColor = "text-alert-yellow border-alert-yellow/30";

  const [log, setLog] = useState<{ text: string; type: FooterLogType }>({ text: "SYSTEM_ONLINE", type: 'info' });
  const textRef = useRef(log.text);

  useEffect(() => {
    // Current line's claim on the ticker (sim seconds)
    let curPriority = 0;
    let curT0 = -1;
    let curHold = 0;
    let lastEventT = getSimTime();
    let lastFillerT = -Infinity;
    let lastStampT = lastEventT;
    /** 'gameover' / 'zen' pin the ticker until that state ends. */
    let pinned: 'gameover' | 'zen' | null = null;

    const show = (text: string, type: FooterLogType) => {
      textRef.current = text;
      setLog((prev) => (prev.text === text && prev.type === type ? prev : { text, type }));
    };

    /** Guard against the sim clock being reset (new session): never hold on a stale timestamp. */
    const nowSim = () => {
      const now = getSimTime();
      if (now < lastStampT) {
        curPriority = 0;
        curT0 = -1;
        lastEventT = now;
        lastFillerT = -Infinity;
      }
      lastStampT = now;
      return now;
    };

    const isHeld = (now: number, priority: number) =>
      curT0 >= 0 && priority < curPriority && now >= curT0 && now - curT0 < curHold;

    const isCombatActive = () => {
      const state = useGameStore.getState();
      return !state.isZenMode && state.systemIntegrity > 0;
    };

    const push = (text: string, type: FooterLogType, priority: number, hold: number = HOLD_S[priority] ?? 1) => {
      if (pinned) return;
      const now = nowSim();
      lastEventT = now;
      if (isHeld(now, priority)) return;
      curPriority = priority;
      curT0 = now;
      curHold = hold;
      show(text, type);
    };

    const unsubs = [
      GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ALERT: ${getPanelTitle(p.id)} TAKING DAMAGE`, 'warn', 1);
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => {
        if (!isCombatActive()) return;
        push('>> WARNING: HULL BREACH DETECTED', 'warn', 2);
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_DIED, () => {
        if (!isCombatActive()) return;
        push('⚠ PILOT DOWN // HOVER THE IDENTITY_CORE CRYSTAL TO REBOOT', 'crit', 4);
      }),
      GameEventBus.subscribe(GameEvents.PLAYER_REVIVED, () => {
        if (!isCombatActive()) return;
        push('>> PILOT REBOOTED // HULL ONLINE', 'restore', 3);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        if (!isCombatActive()) return;
        push(`⚠ CRITICAL: ${getPanelTitle(p.id)} OFFLINE ⚠`, 'crit', 4);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ${getPanelTitle(p.id)} REBOOTED // LINK RESTORED`, 'restore', 2);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        if (!isCombatActive()) return;
        push(`⚠ ${getPanelTitle(p.id)} HIJACKED // LEECH DRAIN ACTIVE // CUT THE TETHER`, 'hijack', 3);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_PURGED, (p) => {
        if (!isCombatActive()) return;
        push(`>> ${getPanelTitle(p.id)} PURGED // HIJACK SEVERED`, 'restore', 2);
      }),
      GameEventBus.subscribe(GameEvents.PANEL_OVERCLOCKED, (p) => {
        if (!isCombatActive()) return;
        const buff = (p.buffLabel || '').trim().toUpperCase();
        push(`⚡ ${getPanelTitle(p.id)} OVERCLOCKED${buff ? ` // ${buff}` : ''}`, 'overclock', 3);
      }),
      GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        if (!isCombatActive()) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        const label = p.id === 'BOSS_OVERLORD'
            ? 'KERNEL BREACH // OVERLORD_CORE'
            : p.label.replace(/[⚠️]/g, '').trim().toUpperCase();
        const modifier = p.modifierLabel.trim().toUpperCase();
        // "SEC-01 // BREACH 01 // MEMORY_LEAK_SWARM // +25% XP GAIN" (no redundant "BREACH: BREACH")
        push(
          `>> ${sectorTag} // ${label}${modifier ? ` // ${modifier}` : ''}`,
          p.id === 'BOSS_OVERLORD' ? 'crit' : 'info',
          3
        );
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, (p) => {
        if (!isCombatActive()) return;
        const label = (p?.label || '[SYS] SECTOR CLIMAX // HULL & PANELS RESTORED').trim().toUpperCase();
        push(`>> ${label}`, 'restore', 3);
      }),
      GameEventBus.subscribe(GameEvents.SECTOR_CLEARED, () => {
        if (!isCombatActive()) return;
        push('>> SECTOR PURGED // +2 UPGRADE POINTS // NEXT BREACH INBOUND', 'restore', 3);
      }),
      GameEventBus.subscribe(GameEvents.BOSS_SPAWNED, (p) => {
        if (!isCombatActive()) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        push(`>> KERNEL BREACH: ${p.name || 'OVERLORD_CORE'} DETECTED [${sectorTag} // HP:${Math.round(p.maxHp)}]`, 'crit', 4);
      }),
      GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        if (!isCombatActive()) return;
        const label = (p.label || `PHASE ${p.phase}`).trim().toUpperCase();
        push(
          p.phase <= 1 ? `>> OVERLORD_CORE ENGAGED: ${label}` : `>> OVERLORD_CORE ESCALATION: ${label}`,
          p.phase >= 3 ? 'crit' : 'warn',
          4
        );
      }),
      GameEventBus.subscribe(GameEvents.BOSS_DEFEATED, () => {
        if (!isCombatActive()) return;
        push('>> OVERLORD_CORE DESTROYED // KERNEL SECURED', 'restore', 4);
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        if (!isCombatActive()) return;
        // No seconds here: the stage band chip is the single live overdrive countdown
        push('>> OVERDRIVE SURGE ENGAGED // HYPER-CYCLE ONLINE', 'overdrive', 3);
      }),
      GameEventBus.subscribe(GameEvents.OVERDRIVE_ENDED, () => {
        if (!isCombatActive()) return;
        push('>> OVERDRIVE SPENT // CORE RECHARGING', 'info', 2);
      }),
      GameEventBus.subscribe(GameEvents.GAME_OVER, () => {
        show('⚠ SYSTEM FAILURE // CONNECTION LOST ⚠', 'crit');
        pinned = 'gameover';
      }),
      GameEventBus.subscribe(GameEvents.ZEN_MODE_ENABLED, () => {
        show('∞ ZEN MODE ACTIVE // STRESS DISSOLVING...', 'zen');
        pinned = 'zen';
      }),
    ];

    // Ticker: once event lines expire, echo what is STILL happening (hijack, overdrive, boss phase,
    // pilot down, offline panels); idle filler only after a genuinely calm stretch. Everything is
    // judged in sim time, so a paused or frozen simulation never drifts into filler.
    const interval = setInterval(() => {
      const state = useGameStore.getState();
      if (pinned === 'gameover' && state.systemIntegrity > 0 && !state.isZenMode) pinned = null;
      if (pinned === 'zen' && !state.isZenMode) pinned = null;
      if (pinned || !isCombatActive()) return;

      const now = nowSim();
      if (curT0 >= 0 && now >= curT0 && now - curT0 < curHold) return;

      const ongoing = describeOngoing();
      if (ongoing) {
        if (textRef.current !== ongoing.text || curPriority !== 2) {
          curPriority = 2;
          curT0 = now;
          curHold = STATUS_HOLD_S;
          show(ongoing.text, ongoing.type);
        } else {
          // Same status still true: keep it up without re-animating
          curT0 = now;
          curHold = STATUS_HOLD_S;
        }
        return;
      }

      if (now - lastEventT >= IDLE_AFTER_S && now - lastFillerT >= IDLE_ROTATE_S) {
        lastFillerT = now;
        curPriority = 0;
        curT0 = -1;
        show(IDLE_MESSAGES[Math.floor(Math.random() * IDLE_MESSAGES.length)] || FALLBACK_LOG_TEXT, 'info');
      }
    }, TICK_MS);

    return () => {
      unsubs.forEach((u) => u());
      clearInterval(interval);
    };
  }, []);

  const displayText = log.text.trim() || FALLBACK_LOG_TEXT;

  return (
    <footer className={clsx("w-full h-8 border-t bg-black flex items-center justify-between px-4 z-[85] shrink-0 text-[12px] font-tech overflow-hidden transition-colors duration-[2000ms]", globalColor)}>
      <div className="flex-1 flex items-center gap-2 overflow-hidden mr-4">
        <span className="shrink-0 font-bold">LOG:</span>
        <motion.span
          key={displayText}
          initial={{ opacity: 0.45, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className={clsx(
            "whitespace-nowrap font-bold tracking-wider truncate",
            isZenMode ? "text-purple-300 animate-pulse" :
            isGameOver || log.type === 'crit' ? "text-critical-red animate-pulse" :
            log.type === 'hijack' ? "text-[#FFB000]" :
            log.type === 'overclock' ? "text-[#FFD700]" :
            log.type === 'overdrive' ? "text-[#FFD700]" :
            log.type === 'restore' ? "text-primary-green-light" :
            log.type === 'warn' ? "text-alert-yellow" :
            "text-primary-green"
          )}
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
