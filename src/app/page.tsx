'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { MotionConfig } from 'framer-motion';
import { clsx } from 'clsx';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useRunStore } from '@/engine/run/useRunStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { GameProvider } from '@/engine/state/GameContext';
import { CustomCursor } from '@/ui/kit/atoms/CustomCursor';
import { WebGLErrorBoundary } from '@/ui/os/overlays/ErrorBoundary';
import { GlobalBackdrop } from '@/ui/os/overlays/GlobalBackdrop';
import { MetaManager } from '@/ui/os/system/MetaManager';
import { MobileGateModal, GateVariant } from '@/ui/os/overlays/MobileGateModal';
import { SemanticContent } from '@/ui/system/SemanticContent';
import { PWARegister } from '@/ui/system/PWARegister';
import { DOM_ID } from '@/ui/config/DOMConfig';
import { Desktop } from '@/ui/desktop/Desktop';
import { GameHud } from '@/ui/game/GameHud';
import { BossBar, CoachHint, EdgeFx, WaveBanner } from '@/ui/game/CombatOverlays';
import { BOOT_EXIT_MS, BootScreen } from '@/ui/game/BootScreen';
import { DraftScreen, EndScreen, PauseScreen } from '@/ui/game/Screens';
import { useOsMood } from '@/ui/game/useOsMood';
import { useRunBridge } from '@/ui/game/useRunBridge';
import { LAYOUT_EVENT } from '@/ui/config/DOMConfig';

const SceneCanvas = dynamic(() => import('@/ui/sim/SceneCanvas').then((m) => m.SceneCanvas), { ssr: false });
const GameOverlay = dynamic(() => import('@/ui/sim/GameCanvas').then((m) => m.GameOverlay), { ssr: false });
const AboutModal = dynamic(() => import('@/ui/os/apps/identity/AboutModal').then((m) => m.AboutModal), { ssr: false });
const FeedModal = dynamic(() => import('@/ui/os/apps/feed/FeedModal').then((m) => m.FeedModal), { ssr: false });
const GalleryModal = dynamic(() => import('@/ui/os/apps/gallery/GalleryModal').then((m) => m.GalleryModal), { ssr: false });
const ContactModal = dynamic(() => import('@/ui/os/apps/contact/ContactModal').then((m) => m.ContactModal), { ssr: false });
const SettingsModal = dynamic(() => import('@/ui/os/apps/settings/SettingsModal').then((m) => m.SettingsModal), { ssr: false });
const DonationModal = dynamic(() => import('@/ui/os/apps/donate/DonationModal').then((m) => m.DonationModal), { ssr: false });
const DebugOverlay = dynamic(() => import('@/ui/os/apps/debug/DebugOverlay').then((m) => m.DebugOverlay), { ssr: false });
const SimulationHUD = dynamic(() => import('@/ui/os/apps/sandbox/SimulationHUD').then((m) => m.SimulationHUD), { ssr: false });
const HoloBackground = dynamic(() => import('@/ui/os/apps/sandbox/layout/HoloBackground').then((m) => m.HoloBackground), { ssr: false });

/** The desktop is laid out at no less than this, then scaled down to fit small or embedded windows. */
const DESIGN_MIN = { width: 1100, height: 600 };
const HUD_HEIGHT = 56;

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const useDeskFit = () => {
  const [fit, setFit] = useState({ scale: 1, width: '100%', height: '100%' });
  useEffect(() => {
    const measure = () => {
      const w = window.innerWidth;
      const h = window.innerHeight - HUD_HEIGHT;
      const scale = Math.min(1, w / DESIGN_MIN.width, h / DESIGN_MIN.height);
      setFit(
        scale < 1
          ? { scale, width: `${w / scale}px`, height: `${h / scale}px` }
          : { scale: 1, width: '100%', height: '100%' }
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  // Windows are hit-tested in world space: re-measure once a layout change has painted
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event(LAYOUT_EVENT)), 60);
    return () => clearTimeout(t);
  }, [fit]);
  return fit;
};

// Browser facts that never change after load (false while prerendering)
const subscribeNever = () => () => {};
const readDebugAllowed = () =>
  process.env.NODE_ENV === 'development' || new URLSearchParams(window.location.search).get('debug') === '1';

export default function Home() {
  const bootState = useStore((s) => s.bootState);
  const setBootState = useStore((s) => s.setBootState);
  const setIntroDone = useStore((s) => s.setIntroDone);
  const activeModal = useStore((s) => s.activeModal);
  const isDebugOpen = useStore((s) => s.isDebugOpen);
  const isDebugMinimized = useStore((s) => s.isDebugMinimized);
  const setSimulationPaused = useStore((s) => s.setSimulationPaused);
  const sandboxView = useStore((s) => s.sandboxView);
  const sessionId = useStore((s) => s.sessionId);
  const isZenMode = useGameStore((s) => s.isZenMode);
  const phase = useRunStore((s) => s.phase);
  const fit = useDeskFit();
  useRunBridge();
  useOsMood();

  const isSandbox = bootState === 'sandbox';
  const onTitle = bootState === 'standby';
  const live = phase === 'playing' || phase === 'draft';

  const [showGate, setShowGate] = useState(false);
  const [gateVariant, setGateVariant] = useState<GateVariant>('MOBILE');
  const [gateOverridden, setGateOverridden] = useState(false);
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  const debugAllowed = useSyncExternalStore(subscribeNever, readDebugAllowed, () => false);
  const [paused, setPaused] = useState(false);
  const [bootLeaving, setBootLeaving] = useState(false);

  useEffect(() => {
    AudioSystem.init();
  }, []);

  useEffect(() => {
    const evaluate = () => {
      const w = window.innerWidth;
      if (isEmbeddedIframe() || gateOverridden) return setShowGate(false);
      if (w <= 1100) {
        setGateVariant('MOBILE');
        setShowGate(true);
      } else if (w > 3000) {
        setGateVariant('ULTRAWIDE');
        setShowGate(true);
      } else {
        setShowGate(false);
      }
    };
    evaluate();
    window.addEventListener('resize', evaluate);
    return () => window.removeEventListener('resize', evaluate);
  }, [gateOverridden]);

  // One place decides whether the simulation is running
  useEffect(() => {
    if (bootState !== 'active') return;
    const menuOpen = activeModal !== 'none' || (isDebugOpen && !isDebugMinimized) || showGate;
    const stopped = paused || phase === 'draft' || phase === 'victory' || phase === 'defeat';
    setSimulationPaused(menuOpen || stopped);
  }, [bootState, activeModal, isDebugOpen, isDebugMinimized, showGate, paused, phase, setSimulationPaused]);

  // Escape / P pauses a live run; so does switching tabs
  useEffect(() => {
    if (phase !== 'playing') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || useStore.getState().activeModal !== 'none') return;
      if (e.code === 'Escape' || e.code === 'KeyP') setPaused((p) => !p);
    };
    const onHide = () => document.hidden && setPaused(true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      setPaused(false);
    };
  }, [phase]);

  /** Leaves the title screen (first time only). Must run from a user gesture so audio can start. */
  const enterOS = useCallback(() => {
    AudioSystem.init();
    if (useStore.getState().bootState !== 'standby') return;
    AudioSystem.playSound('initialize_impact');
    setBootLeaving(true);
    setTimeout(() => setBootLeaving(false), BOOT_EXIT_MS);
    setBootState('active');
    setIntroDone(true);
    AudioSystem.startMusic();
  }, [setBootState, setIntroDone]);

  const startRun = useCallback(() => {
    enterOS();
    setPaused(false);
    (document.activeElement as HTMLElement | null)?.blur();
    useRunStore.getState().startRun();
  }, [enterOS]);

  const browse = useCallback(() => {
    enterOS();
    setPaused(false);
    useRunStore.getState().enterBrowse();
  }, [enterOS]);

  const zen = useCallback(() => {
    browse();
    AudioSystem.playSound('syn_bass_drop');
    AudioSystem.playAmbience('ambience_core');
    useGameStore.getState().activateZenMode();
  }, [browse]);

  return (
    <MotionConfig reducedMotion="user">
      <GameProvider>
        <PWARegister />
        <SemanticContent />

        <div id={DOM_ID.APP_ROOT} className="relative w-full h-screen overflow-hidden bg-black">
          <MetaManager />
          <CustomCursor />
          <GlobalBackdrop />
          {debugAllowed && <DebugOverlay />}
          <MobileGateModal
            isOpen={showGate}
            variant={gateVariant}
            onOverride={() => {
              AudioSystem.playSound('ui_click');
              setGateOverridden(true);
            }}
          />

          <div className="relative w-full h-full flex flex-col overflow-hidden text-primary-green selection:bg-primary-green selection:text-black font-mono">
            {isSandbox && (sandboxView === 'lab' || sandboxView === 'audio') && (
              <div className="absolute inset-0 z-holo">
                <HoloBackground />
              </div>
            )}

            <WebGLErrorBoundary key={sessionId}>
              <SceneCanvas />
              <div className={clsx('absolute inset-0 z-game-overlay transition-opacity duration-500 pointer-events-none', onTitle ? 'opacity-0' : 'opacity-100')}>
                <GameOverlay />
              </div>
            </WebGLErrorBoundary>

            {isSandbox && <SimulationHUD />}

            {!isSandbox && (
              <>
                {activeModal === 'about' && <AboutModal />}
                {activeModal === 'feed' && <FeedModal />}
                {activeModal === 'gallery' && <GalleryModal />}
                {activeModal === 'contact' && <ContactModal />}
                {activeModal === 'settings' && <SettingsModal />}
                {activeModal === 'donate' && <DonationModal />}

                {mounted && (onTitle || bootLeaving) && !showGate && <BootScreen leaving={!onTitle} onStart={startRun} onBrowse={browse} />}

                {/* The desktop stays mounted behind the boot screen, so its windows are measured before they open */}
                <main
                  aria-hidden={onTitle}
                  inert={onTitle}
                  className="relative flex-1 flex flex-col min-h-0"
                >
                  {mounted ? <GameHud on={!onTitle} onDefend={startRun} onPause={() => setPaused(true)} /> : <div style={{ height: HUD_HEIGHT }} />}
                  <div
                    className={clsx('relative z-panel flex-none origin-top-left transition-opacity duration-1000', isZenMode && 'opacity-0 pointer-events-none')}
                    style={{ width: fit.width, height: fit.scale < 1 ? fit.height : `calc(100vh - ${HUD_HEIGHT}px)`, transform: fit.scale < 1 ? `scale(${fit.scale})` : undefined }}
                  >
                    <Desktop live={live} on={!onTitle} browsing={phase === 'browse'} onDefend={startRun} />
                  </div>
                </main>

                <WaveBanner />
                {live && (
                  <>
                    <BossBar />
                    <EdgeFx />
                  </>
                )}
                {/* Always mounted so it hears the first wave's events; hidden outside a live run */}
                <CoachHint visible={phase === 'playing'} />
                {phase === 'draft' && <DraftScreen />}
                {(phase === 'victory' || phase === 'defeat') && <EndScreen onRetry={startRun} onBrowse={browse} onZen={zen} />}
                {paused && phase === 'playing' && activeModal === 'none' && (
                  <PauseScreen onResume={() => setPaused(false)} onRetry={startRun} onQuit={browse} />
                )}
              </>
            )}
          </div>
        </div>
      </GameProvider>
    </MotionConfig>
  );
}
