'use client';

import dynamic from 'next/dynamic';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { GlassPanel } from '@/ui/kit/atoms/GlassPanel';
import { SocialRow } from '@/ui/kit/molecules/SocialRow';
import { LiveArtGrid } from '@/ui/kit/molecules/LiveArtGrid';
import { HoloCommLog } from '@/ui/kit/molecules/HoloCommLog';
import { IdentityHUD } from '@/ui/kit/molecules/IdentityHUD';
import { Header, HEADER_TOTAL_HEIGHT } from '@/ui/os/desktop/Header';
import { Footer } from '@/ui/os/desktop/Footer';
import { MatrixBootSequence } from '@/ui/os/boot/MatrixBootSequence';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { CustomCursor } from '@/ui/kit/atoms/CustomCursor';
import { ZenBomb } from '@/ui/kit/atoms/ZenBomb';
import { WebGLErrorBoundary } from '@/ui/os/overlays/ErrorBoundary';
import { GlobalBackdrop } from '@/ui/os/overlays/GlobalBackdrop';
import { MetaManager } from '@/ui/os/system/MetaManager';
import { FeedAccessTerminal } from '@/ui/kit/molecules/FeedAccessTerminal';
import { MobileGateModal, GateVariant } from '@/ui/os/overlays/MobileGateModal';
import { GameProvider } from '@/engine/state/GameContext';
import { clsx } from 'clsx';
import { PanelId } from '@/engine/config/PanelConfig';
import { DOM_ID } from '@/ui/config/DOMConfig';
import { SemanticContent } from '@/ui/system/SemanticContent';
import { PWARegister } from '@/ui/system/PWARegister';
import { CombatGroundLayer } from '@/ui/os/system/CombatGroundLayer';
import { useHeaderOcclusionMask } from '@/ui/hooks/useHeaderOcclusionMask';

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
const OverdriveOverlay = dynamic(() => import('@/ui/os/overlays/OverdriveOverlay').then((m) => m.OverdriveOverlay), { ssr: false });
const DeathOverlay = dynamic(() => import('@/ui/os/overlays/DeathOverlay').then((m) => m.DeathOverlay), { ssr: false });
const DangerOverlay = dynamic(() => import('@/ui/os/overlays/DangerOverlay').then((m) => m.DangerOverlay), { ssr: false });
const BossClimaxOverlay = dynamic(() => import('@/ui/os/overlays/BossClimaxOverlay').then((m) => m.BossClimaxOverlay), { ssr: false });

// Vertical budget for the scaled dashboard (desktop). The header row + docked stage band are
// reserved at the top so the stage banner never sits on panel title bars.
const FOOTER_H = 32;
const DASHBOARD_BOTTOM_GAP = 14;

const isEmbeddedIframe = () => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

export default function Home() {
  const setIntroDone = useStore((s) => s.setIntroDone);
  const bootState = useStore((s) => s.bootState);
  const setBootState = useStore((s) => s.setBootState);
  const isBreaching = useStore((s) => s.isBreaching);
  const startBreach = useStore((s) => s.startBreach);
  const activeModal = useStore((s) => s.activeModal);
  const isDebugOpen = useStore((s) => s.isDebugOpen);
  const isDebugMinimized = useStore((s) => s.isDebugMinimized);
  const setSimulationPaused = useStore((s) => s.setSimulationPaused);
  const sandboxView = useStore((s) => s.sandboxView);
  const sessionId = useStore((s) => s.sessionId);

  const startGame = useGameStore((s) => s.startGame);
  const isZenMode = useGameStore((s) => s.isZenMode);
  const isGameOver = useGameStore((s) => s.systemIntegrity <= 0);

  const isSandbox = bootState === 'sandbox';
  const showHoloBackground = isSandbox && (sandboxView === 'lab' || sandboxView === 'audio');

  const [dashboardScale, setDashboardScale] = useState(1);
  const contentRef = useRef<HTMLDivElement>(null);
  const gameOverlayRef = useRef<HTMLDivElement>(null);

  // Panel title bars + status chips stay legible above gameplay: the game-overlay layer is masked
  // to ~40% over every panel header strip (rebuilt on layout changes only, never per frame).
  useHeaderOcclusionMask(
    gameOverlayRef,
    contentRef,
    bootState === 'active' && !isSandbox && !isZenMode && !isGameOver,
    `${dashboardScale}|${sessionId}`
  );

  const [showGate, setShowGate] = useState(false);
  const [gateVariant, setGateVariant] = useState<GateVariant>('MOBILE');
  const [checkDone, setCheckDone] = useState(false);
  const [debugAllowed, setDebugAllowed] = useState(false);
  const gateOverriddenRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isDev = process.env.NODE_ENV === 'development';
    const hasDebugParam = new URLSearchParams(window.location.search).get('debug') === '1';
    setDebugAllowed(isDev || hasDebugParam);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const evaluateViewportGate = () => {
      if (isEmbeddedIframe()) {
        setShowGate(false);
        return;
      }
      if (gateOverriddenRef.current) return;
      const w = window.innerWidth;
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

    evaluateViewportGate();
    setCheckDone(true);

    window.addEventListener('resize', evaluateViewportGate);
    return () => window.removeEventListener('resize', evaluateViewportGate);
  }, []);

  const handleGateOverride = () => {
    gateOverriddenRef.current = true;
    AudioSystem.playSound('ui_click');
    AudioSystem.playRebootZap();
    setShowGate(false);
  };

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout>;
    const handleResize = () => {
      if (!contentRef.current) return;
      const w = window.innerWidth;
      const embedded = isEmbeddedIframe();
      if (w >= 1024) {
        const availableHeight = window.innerHeight - HEADER_TOTAL_HEIGHT - FOOTER_H - DASHBOARD_BOTTOM_GAP;
        const naturalHeight = contentRef.current.scrollHeight;
        const ratio = naturalHeight > 0 ? Math.min(1, availableHeight / naturalHeight) : 1;
        setDashboardScale(Math.floor(ratio * 1000) / 1000);
      } else if (embedded && w >= 640) {
        const PADDING_Y = 32;
        const availableHeight = window.innerHeight - HEADER_TOTAL_HEIGHT - FOOTER_H;
        const naturalHeight = contentRef.current.scrollHeight + PADDING_Y;
        const heightRatio = naturalHeight > 0 ? availableHeight / naturalHeight : 1;
        const widthRatio = w / 1024;
        const ratio = Math.max(0.62, Math.min(1, heightRatio, widthRatio));
        setDashboardScale(Math.floor(ratio * 1000) / 1000);
      } else {
        setDashboardScale(1);
      }
    };
    const debouncedResize = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(handleResize, 100);
    };
    handleResize();
    const observer = new ResizeObserver(debouncedResize);
    if (contentRef.current) observer.observe(contentRef.current);
    window.addEventListener('resize', debouncedResize);
    return () => {
      window.removeEventListener('resize', debouncedResize);
      observer.disconnect();
      clearTimeout(timeoutId);
    };
  }, [bootState]);

  useEffect(() => {
    if (bootState !== 'active') return;
    const checkPauseState = () => {
      const isMenuOpen = activeModal !== 'none';
      const isDebugActive = isDebugOpen && !isDebugMinimized;
      if (isMenuOpen || isDebugActive || showGate) {
        setSimulationPaused(true);
      } else {
        setSimulationPaused(false);
      }
    };
    checkPauseState();
    window.addEventListener('resize', checkPauseState);
    return () => window.removeEventListener('resize', checkPauseState);
  }, [bootState, activeModal, isDebugOpen, isDebugMinimized, setSimulationPaused, showGate]);

  useEffect(() => {
    AudioSystem.init();
  }, []);

  const handleBreachStart = () => {
    AudioSystem.playSound('initialize_impact');
    startBreach();
  };

  const handleBootComplete = () => {
    setTimeout(() => {
      setBootState('active');
      setIntroDone(true);
      AudioSystem.startMusic();
      startGame();
    }, 0);
  };

  const isSceneVisible = bootState !== 'standby' || isBreaching;

  return (
    <MotionConfig reducedMotion="user">
      <GameProvider>
        <PWARegister />
        <SemanticContent />

        <div id={DOM_ID.APP_ROOT} className="relative w-full h-screen overflow-hidden bg-black" style={{ backgroundColor: '#000000' }}>
          <MetaManager />
          <CustomCursor />
          <GlobalBackdrop />
          {debugAllowed && <DebugOverlay />}
          <MobileGateModal isOpen={showGate} variant={gateVariant} onOverride={handleGateOverride} />

          <main className="relative w-full h-full flex flex-col overflow-hidden text-primary-green selection:bg-primary-green selection:text-black font-mono">
            <AnimatePresence>
              {showHoloBackground && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} className="absolute inset-0 z-holo">
                  <HoloBackground />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="absolute inset-0 z-deep bg-black pointer-events-none">
              <img src="/assets/images/social-card.jpg" alt="MESOELFY_OS Background" className="w-full h-full object-cover opacity-50" />
              <div className="absolute inset-0 bg-black/50" />
            </div>

            <WebGLErrorBoundary key={sessionId}>
              <SceneCanvas className={clsx("blur-0 transition-opacity duration-[500ms]", isSceneVisible ? "opacity-100" : "opacity-0")} />
              <div ref={gameOverlayRef} className={clsx("absolute inset-0 z-game-overlay transition-opacity duration-[500ms] pointer-events-none", isSceneVisible ? "opacity-100" : "opacity-0")}>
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
                <ZenBomb />
              </>
            )}

            {bootState === 'active' && !isSandbox && (
              <>
                <CombatGroundLayer />
                <BossClimaxOverlay />
                <DangerOverlay />
                <OverdriveOverlay />
                <DeathOverlay />
              </>
            )}

            {checkDone && bootState === 'standby' && !showGate && (
              <MatrixBootSequence onComplete={handleBootComplete} onBreachStart={handleBreachStart} />
            )}

            {!isSandbox && (
              <div className={`relative flex-1 flex flex-col h-full transition-opacity duration-1000 ease-in-out ${bootState === 'active' ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                <Header />
                <div className="flex-1 min-h-0 relative z-panel w-full overflow-y-auto lg:overflow-hidden">
                  <div className="w-full origin-top transition-transform duration-300 ease-out" style={{ transform: `scale(${dashboardScale})`, marginBottom: `-${(1 - dashboardScale) * 100}%` }}>
                    <div ref={contentRef} className="w-full max-w-[1600px] mx-auto p-4 md:px-6 lg:pt-3 lg:pb-0">
                      <AnimatePresence>
                        {!isZenMode && (
                          <motion.div className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 w-full pb-8 lg:pb-0" initial="hidden" animate="visible" exit={{ opacity: 0, scale: 0.95, filter: "blur(10px)", transition: { duration: 2.0, ease: "easeInOut" } }} variants={{ hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.05, delayChildren: 0.0 } } }}>
                            <div className="md:col-span-4 flex flex-col gap-4 md:gap-6 h-auto">
                              <GlassPanel title="IDENTITY_CORE" className="h-auto min-h-[400px]" gameId={PanelId.IDENTITY}> <IdentityHUD /> </GlassPanel>
                              <GlassPanel title="SOCIAL_UPLINK" className="h-52 shrink-0" gameId={PanelId.SOCIAL}> <SocialRow /> </GlassPanel>
                            </div>
                            <div className="md:col-span-8 flex flex-col gap-4 md:gap-6 h-auto">
                              <GlassPanel title="LATEST_LOGS" className="h-[30vh] min-h-[150px] shrink-0" gameId={PanelId.FEED}> <FeedAccessTerminal /> </GlassPanel>
                              <div className="flex flex-col md:flex-row gap-4 md:gap-6 items-start w-full">
                                <GlassPanel title="ART_DB" className="flex-1 h-auto" gameId={PanelId.ART}> <LiveArtGrid /> </GlassPanel>
                                <GlassPanel title="HOLO_COMM" className="w-full md:w-[45%] shrink-0 h-auto" gameId={PanelId.VIDEO}> <HoloCommLog /> </GlassPanel>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                </div>
                <Footer />
              </div>
            )}
          </main>
        </div>
      </GameProvider>
    </MotionConfig>
  );
}
