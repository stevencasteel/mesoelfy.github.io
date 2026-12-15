import { useEffect, useState, useRef } from 'react';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { motion } from 'framer-motion';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { clsx } from 'clsx';

const IDLE_MESSAGES = [
  "SYSTEM_MONITORING...", "SCANNING_LATENT_SECTORS...", "ENCRYPTION_ACTIVE...",
  "PACKET_STREAM_STABLE...", "PINGING_NEURAL_NET...", "RENDERING_CONTEXT...",
];

const FALLBACK_LOG_TEXT = "SYSTEM_MONITORING...";

type FooterLogType = 'info' | 'warn' | 'crit' | 'zen' | 'overdrive' | 'restore';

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
  const lockUntilRef = useRef(0);
  // The sector-climax restore line outranks the boss entrance lines that follow it in the same beat
  const restoreUntilRef = useRef(0);

  useEffect(() => {
    const canUpdate = () => {
        const state = useGameStore.getState();
        if (state.systemIntegrity <= 0 && !state.isZenMode) return false;
        return Date.now() > lockUntilRef.current;
    };

    const isCombatActive = () => {
        const state = useGameStore.getState();
        return !state.isZenMode && state.systemIntegrity > 0;
    };

    const unsubHit = GameEventBus.subscribe(GameEvents.PLAYER_HIT, () => {
        if (!canUpdate()) return;
        setLog({ text: ">> WARNING: HULL BREACH DETECTED", type: 'warn' });
        lockUntilRef.current = Date.now() + 1000;
    });
    const unsubDamage = GameEventBus.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
        if (!canUpdate()) return;
        setLog({ text: `>> ALERT: SECTOR [${p.id.toUpperCase()}] SUSTAINING DAMAGE`, type: 'warn' });
        lockUntilRef.current = Date.now() + 1500;
    });
    const unsubDestroy = GameEventBus.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        if (!isCombatActive()) return;
        setLog({ text: `⚠ CRITICAL: SECTOR [${p.id.toUpperCase()}] OFFLINE ⚠`, type: 'crit' });
        lockUntilRef.current = Date.now() + 3000;
    });
    const unsubScenario = GameEventBus.subscribe(GameEvents.SCENARIO_CHANGED, (p) => {
        if (!isCombatActive()) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        const label = p.id === 'BOSS_OVERLORD'
            ? 'KERNEL BREACH // OVERLORD_CORE'
            : p.label.replace(/[\u26A0\uFE0F]/g, '').trim().toUpperCase();
        const modifier = p.modifierLabel.trim().toUpperCase();
        // "SEC-01 // BREACH 01 // MEMORY_LEAK_SWARM // +25% XP GAIN" (no redundant "BREACH: BREACH")
        setLog({
            text: `>> ${sectorTag} // ${label}${modifier ? ` // ${modifier}` : ''}`,
            type: p.id === 'BOSS_OVERLORD' ? 'crit' : 'info',
        });
        lockUntilRef.current = Date.now() + 2000;
    });
    const unsubBossSpawn = GameEventBus.subscribe(GameEvents.BOSS_SPAWNED, (p) => {
        if (!isCombatActive() || Date.now() < restoreUntilRef.current) return;
        const sectorTag = `SEC-${String(Math.max(1, Math.floor(p.sector || 1))).padStart(2, '0')}`;
        setLog({
            text: `>> KERNEL BREACH: ${p.name || 'OVERLORD_CORE'} DETECTED [${sectorTag} // HP:${Math.round(p.maxHp)}]`,
            type: 'crit',
        });
        lockUntilRef.current = Date.now() + 2500;
    });
    const unsubBossPhase = GameEventBus.subscribe(GameEvents.BOSS_PHASE_CHANGED, (p) => {
        if (!isCombatActive()) return;
        if (p.phase <= 1 && Date.now() < restoreUntilRef.current) return;
        const label = (p.label || `PHASE ${p.phase}`).trim().toUpperCase();
        setLog({
            text: `>> OVERLORD_CORE ESCALATION: ${label}`,
            type: p.phase >= 3 ? 'crit' : 'warn',
        });
        lockUntilRef.current = Date.now() + 2200;
    });
    const unsubOverdrive = GameEventBus.subscribe(GameEvents.OVERDRIVE_ACTIVATED, () => {
        if (!isCombatActive()) return;
        setLog({
            // No seconds here: the stage band chip is the single live overdrive countdown
            text: `>> OVERDRIVE SURGE ENGAGED // HYPER-CYCLE ONLINE`,
            type: 'overdrive',
        });
        lockUntilRef.current = Date.now() + 2000;
    });
    const unsubClimax = GameEventBus.subscribe(GameEvents.SECTOR_CLIMAX, (p) => {
        if (!isCombatActive()) return;
        const label = (p?.label || '[SYS] SECTOR CLIMAX // HULL & PANELS RESTORED').trim().toUpperCase();
        setLog({ text: `>> ${label}`, type: 'restore' });
        lockUntilRef.current = Date.now() + 2600;
        restoreUntilRef.current = Date.now() + 2600;
    });
    const unsubGameOver = GameEventBus.subscribe(GameEvents.GAME_OVER, () => {
        setLog({ text: "⚠ SYSTEM FAILURE // CONNECTION LOST ⚠", type: 'crit' });
        lockUntilRef.current = Date.now() + 999999999; 
    });
    const unsubZen = GameEventBus.subscribe(GameEvents.ZEN_MODE_ENABLED, () => {
        setLog({ text: "∞ ZEN MODE ACTIVE // STRESS DISSOLVING...", type: 'zen' });
        lockUntilRef.current = Date.now() + 999999999; 
    });
    
    const interval = setInterval(() => {
        if (canUpdate() && !useGameStore.getState().isZenMode) {
            setLog({ text: IDLE_MESSAGES[Math.floor(Math.random() * IDLE_MESSAGES.length)] || FALLBACK_LOG_TEXT, type: 'info' });
        }
    }, 4000);

    return () => {
        unsubHit();
        unsubDamage();
        unsubDestroy();
        unsubScenario();
        unsubBossSpawn();
        unsubBossPhase();
        unsubOverdrive();
        unsubClimax();
        unsubGameOver();
        unsubZen();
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
