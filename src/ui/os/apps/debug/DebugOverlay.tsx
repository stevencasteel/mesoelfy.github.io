import { useEffect, useState } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { TimeSystem } from '@/engine/systems/TimeSystem';
import { Terminal, Box, Activity, Shield, MinusSquare, X, Play, PauseCircle } from 'lucide-react';
import { clsx } from 'clsx';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents } from '@/engine/signals/GameEvents';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { DotGridBackground } from '@/ui/kit/atoms/DotGridBackground';
import { OverridesTab } from './tabs/OverridesTab';
import { SandboxTab } from './tabs/SandboxTab';
import { StatsTab } from './tabs/StatsTab';
import { ConsoleTab } from './tabs/ConsoleTab';

type Tab = 'OVERRIDES' | 'SANDBOX' | 'STATS' | 'CONSOLE';

const TABS: { id: Tab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'OVERRIDES', label: 'ROOT_ACCESS', icon: Shield },
  { id: 'SANDBOX', label: 'HOLO_DECK', icon: Box },
  { id: 'STATS', label: 'TELEMETRY', icon: Activity },
  { id: 'CONSOLE', label: 'KERNEL_LOG', icon: Terminal },
];

const IGNORED_EVENTS = new Set([
  GameEvents.PLAYER_FIRED,
  GameEvents.ENEMY_DAMAGED,
  GameEvents.ENEMY_SPAWNED,
  GameEvents.PROJECTILE_CLASH,
  GameEvents.SPAWN_FX,
]);

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable || target.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  return false;
};

const isDebugActivationAllowed = (): boolean => {
  if (process.env.NODE_ENV === 'development') return true;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('debug') === '1';
};

export const DebugOverlay = () => {
  const isDebugOpen = useStore((s) => s.isDebugOpen);
  const isDebugMinimized = useStore((s) => s.isDebugMinimized);
  const toggleDebugMenu = useStore((s) => s.toggleDebugMenu);
  const setDebugFlag = useStore((s) => s.setDebugFlag);
  const activeModal = useStore((s) => s.activeModal);
  const closeModal = useStore((s) => s.closeModal);

  const [activeTab, setActiveTab] = useState<Tab>('OVERRIDES');
  const [stats, setStats] = useState({ active: 0, pooled: 0, total: 0, fps: 0 });
  const [logs, setLogs] = useState<{ time: string; msg: string; type: string }[]>([]);
  const [isLogLive, setIsLogLive] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;

      if (e.key === '`' || e.key === '~') {
        if (!isDebugActivationAllowed()) return;
        const willBeOpen = !isDebugOpen && !isDebugMinimized;
        if (willBeOpen) {
          setDebugFlag('godMode', true);
          setDebugFlag('panelGodMode', true);
          setDebugFlag('peaceMode', true);
        }
        if (activeModal === 'settings') {
          closeModal();
          useStore.setState({ isDebugOpen: true, isDebugMinimized: false });
          AudioSystem.playSound('ui_menu_open');
        } else if (isDebugMinimized) {
          useStore.setState({ isDebugMinimized: false, isDebugOpen: true });
          AudioSystem.playSound('ui_menu_open');
        } else {
          toggleDebugMenu();
          AudioSystem.playSound(!isDebugOpen ? 'ui_menu_open' : 'ui_menu_close');
        }
      } else if (e.key === 'Escape') {
        if (isDebugOpen) {
          e.preventDefault();
          useStore.setState({ isDebugOpen: false, isDebugMinimized: false });
          AudioSystem.playSound('ui_menu_close');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleDebugMenu, isDebugMinimized, isDebugOpen, setDebugFlag, activeModal, closeModal]);

  useEffect(() => {
    if (!isLogLive || !isDebugOpen) return;
    const handlers = Object.values(GameEvents).map((evt) => {
      return GameEventBus.subscribe(evt as GameEvents, (payload: unknown) => {
        if (IGNORED_EVENTS.has(evt as GameEvents)) return;
        const time = new Date().toLocaleTimeString().split(' ')[0];
        let msg = `${evt}`;
        const p = payload as Record<string, unknown> | null | undefined;
        if (evt === GameEvents.LOG_DEBUG && p && typeof p.msg === 'string') {
          msg = typeof p.source === 'string' ? `[${p.source}] ${p.msg}` : p.msg;
        } else if (p && p.type !== undefined) {
          msg += ` [${String(p.type)}]`;
        } else if (p && p.id !== undefined) {
          msg += ` [ID:${String(p.id)}]`;
        }
        setLogs((prev) => {
          const newLogs = [...prev, { time, msg, type: evt }];
          return newLogs.length > 50 ? newLogs.slice(newLogs.length - 50) : newLogs;
        });
      });
    });
    return () => handlers.forEach((unsub) => unsub());
  }, [isLogLive, isDebugOpen]);

  useEffect(() => {
    if (!isDebugOpen) return;
    const pollInterval = setInterval(() => {
      let fps = 0;
      let regStats = { active: 0, pooled: 0, totalAllocated: 0 };
      try {
        const timeSys = ServiceLocator.getSystem<TimeSystem>('TimeSystem');
        fps = timeSys.fps;
        const reg = ServiceLocator.getRegistry();
        if (reg) regStats = reg.getStats();
      } catch {}
      setStats({ active: regStats.active, pooled: regStats.pooled, total: regStats.totalAllocated, fps });
    }, 250);
    return () => clearInterval(pollInterval);
  }, [isDebugOpen]);

  if (!isDebugOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kernel Debug Console"
      className="fixed inset-0 z-debug flex items-center justify-center bg-black/80 backdrop-blur-md font-mono text-primary-green p-4 pointer-events-auto"
    >
      <div className="w-full max-w-4xl bg-[#050a05] border border-primary-green/50 shadow-[0_0_100px_rgba(0,255,65,0.1)] flex flex-col h-[650px] max-h-[90vh] overflow-hidden relative rounded-sm">
        <div className="h-12 border-b border-primary-green/30 bg-primary-green/5 flex items-center justify-between px-6 shrink-0 relative z-20">
          <div className="flex items-center gap-3">
            <Terminal size={18} className="text-primary-green animate-pulse" />
            <div className="flex flex-col leading-none">
              <span className="font-header font-black tracking-widest text-sm">KERNEL_DEBUG</span>
              <span className="text-[9px] opacity-60 font-mono">ROOT_ACCESS_GRANTED</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Minimize debug panel"
              onClick={() => { useStore.setState({ isDebugMinimized: true, isDebugOpen: false }); AudioSystem.playSound('ui_menu_close'); }}
              className="hover:text-white transition-colors p-2 hover:bg-white/10 rounded"
            >
              <MinusSquare size={16} />
            </button>
            <button
              type="button"
              aria-label="Close modal"
              onClick={() => { useStore.setState({ isDebugOpen: false, isDebugMinimized: false }); AudioSystem.playSound('ui_menu_close'); }}
              className="hover:text-critical-red transition-colors p-2 hover:bg-critical-red/10 rounded"
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="flex flex-1 min-h-0 relative z-10">
          <DotGridBackground className="opacity-5" />
          <div className="w-40 md:w-56 border-r border-primary-green/20 bg-black/40 flex flex-col relative z-20 py-4">
            {TABS.map((tab) => (
              <button
                type="button"
                key={tab.id}
                onClick={() => { setActiveTab(tab.id); AudioSystem.playClick(); }}
                className={clsx(
                  "px-4 md:px-6 py-3 text-left text-xs font-bold tracking-widest flex items-center gap-3 transition-all relative overflow-hidden",
                  activeTab === tab.id ? "text-primary-green bg-primary-green/10" : "text-primary-green-dim hover:text-white hover:bg-white/5"
                )}
              >
                {activeTab === tab.id && <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary-green shadow-[0_0_10px_#78F654]" />}
                <tab.icon size={16} />
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex-1 p-6 md:p-8 overflow-y-auto scrollbar-thin scrollbar-thumb-primary-green/50 scrollbar-track-black relative z-20 flex flex-col">
            {activeTab === 'CONSOLE' && (
              <div className="flex items-center justify-between mb-4 border-b border-white/10 pb-2">
                <span className="text-xs font-bold text-gray-400">EVENT_STREAM</span>
                <button
                  type="button"
                  onClick={() => { setIsLogLive(!isLogLive); AudioSystem.playClick(); }}
                  className={clsx(
                    "flex items-center gap-2 px-3 py-1 rounded-full text-[9px] font-bold tracking-wider transition-all border",
                    isLogLive
                      ? "border-primary-green text-primary-green bg-primary-green/10 shadow-[0_0_10px_rgba(0,255,65,0.3)]"
                      : "border-gray-600 text-gray-400 bg-black/40 hover:border-gray-400"
                  )}
                >
                  <div className={clsx("w-2 h-2 rounded-full transition-colors", isLogLive ? "bg-primary-green animate-pulse" : "bg-gray-400")} />
                  {isLogLive ? "LIVE FEED: ON" : "LIVE FEED: PAUSED"}
                  {isLogLive ? <PauseCircle size={10} /> : <Play size={10} />}
                </button>
              </div>
            )}
            <div className="flex-1 min-h-0 relative">
              {activeTab === 'OVERRIDES' && <OverridesTab closeDebug={() => { useStore.setState({ isDebugOpen: false, isDebugMinimized: false }); AudioSystem.playSound('ui_menu_close'); }} />}
              {activeTab === 'SANDBOX' && <SandboxTab closeDebug={() => { useStore.setState({ isDebugOpen: false, isDebugMinimized: false }); AudioSystem.playSound('ui_menu_close'); }} />}
              {activeTab === 'STATS' && <StatsTab stats={stats} />}
              {activeTab === 'CONSOLE' && <ConsoleTab logs={logs} />}
            </div>
          </div>
        </div>
        <div className="h-8 bg-black/80 border-t border-primary-green/20 flex justify-between items-center px-6 text-[9px] text-primary-green-dim font-mono z-20">
          <span>MESOELFY_OS // DEBUG_BUILD</span>
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-primary-green animate-pulse" />
            <span>SYSTEM_ACTIVE</span>
          </div>
        </div>
      </div>
    </div>
  );
};
