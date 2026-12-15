import { useRef, useEffect, CSSProperties } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { clsx } from 'clsx';
import { BootHeader } from './atoms/BootHeader';
import { AsciiRenderer } from './atoms/AsciiRenderer';
import { TypedLog } from './atoms/TypedLog';
import { BootStyles } from './atoms/BootStyles';
import { BootBackdrop } from './atoms/BootBackdrop';
import { BootTopBar } from './atoms/BootTopBar';
import { BootPanelFrame } from './atoms/BootPanelFrame';
import { DiagnosticsPanel } from './atoms/DiagnosticsPanel';
import { HexDumpPanel } from './atoms/HexDumpPanel';
import { ThreatScanPanel } from './atoms/ThreatScanPanel';
import { SineScroller } from './atoms/SineScroller';
import { DotGridBackground } from '@/ui/kit/atoms/DotGridBackground';
import { useBootSequence } from './hooks/useBootSequence';
import { useMatrixRain } from './hooks/useMatrixRain';
import { useStageScale, WIDE_STAGE, COMPACT_STAGE } from './hooks/useStageScale';
import { formatBootStamp, BOOT_STEP_PROGRESS } from './data/bootLogs';
import { SCROLLER_TEXT } from './data/bootContent';
import { ASCII_TITLE } from '@/engine/config/TextAssets';
import { Zap, ZapOff, ChevronRight, Power, AlertTriangle, Heart, CornerDownLeft } from 'lucide-react';
import { useStore } from '@/engine/state/global/useStore';

const ASCII_GHOST = ASCII_TITLE.replace(/^\n/, '').replace(/\n$/, '');

/** Accent colour per narrative step: green → red (unsafe) → purple (bypass) → green → caution yellow. */
const accentForStep = (step: number): string => {
  if (step === 3) return '#FF003C';
  if (step === 4) return '#BC86BA';
  if (step >= 6) return '#eae747';
  return '#78F654';
};

const GraphicsToggle = ({ mode, setMode }: { mode: 'HIGH' | 'POTATO', setMode: (m: 'HIGH' | 'POTATO') => void }) => {
  const isHigh = mode === 'HIGH';

  return (
    <div className="relative w-full h-16 bg-[#050505] border border-white/10 p-1 flex select-none">
      <div className="absolute inset-0 opacity-10 pointer-events-none"
           style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '4px 4px' }}
      />
      <motion.div
        layout
        initial={false}
        animate={{
          x: isHigh ? 0 : '100%',
          borderColor: isHigh ? '#78F654' : '#eae747',
          backgroundColor: isHigh ? 'rgba(120,246,84,0.05)' : 'rgba(234,231,71,0.05)'
        }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] border shadow-[0_0_20px_rgba(0,0,0,0.5)] z-0"
      >
        <div className={clsx("absolute inset-0 bg-gradient-to-r opacity-20", isHigh ? "from-primary-green/20 to-transparent" : "from-alert-yellow/20 to-transparent")} />
        <div className={clsx("absolute top-0 left-0 w-2 h-2 border-t-2 border-l-2", isHigh ? "border-primary-green" : "border-alert-yellow")} />
        <div className={clsx("absolute bottom-0 right-0 w-2 h-2 border-b-2 border-r-2", isHigh ? "border-primary-green" : "border-alert-yellow")} />
      </motion.div>

      <button
        type="button"
        onClick={() => { setMode('HIGH'); AudioSystem.playClick(); }}
        onMouseEnter={() => AudioSystem.playHover()}
        aria-pressed={isHigh}
        className="flex-1 relative z-10 flex items-center justify-center gap-3.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
      >
        <Zap
            size={20}
            className={clsx("transition-all duration-300", isHigh ? "text-primary-green fill-primary-green" : "text-gray-400 group-hover:text-gray-200")}
        />
        <div className="flex flex-col items-start text-left">
            <span className={clsx("font-header font-black tracking-widest text-[13px] transition-colors duration-300", isHigh ? "text-white" : "text-gray-400 group-hover:text-gray-200")}>
                HIGH_VOLTAGE
            </span>
            <span className={clsx("font-tech text-[11px] tracking-wider transition-colors duration-300", isHigh ? "text-primary-green-light" : "text-gray-400")}>
                FULL_FIDELITY
            </span>
        </div>
      </button>

      <button
        type="button"
        onClick={() => { setMode('POTATO'); AudioSystem.playClick(); }}
        onMouseEnter={() => AudioSystem.playHover()}
        aria-pressed={!isHigh}
        className="flex-1 relative z-10 flex items-center justify-center gap-3.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-alert-yellow"
      >
        <ZapOff
            size={20}
            className={clsx("transition-all duration-300", !isHigh ? "text-alert-yellow fill-alert-yellow" : "text-gray-400 group-hover:text-gray-200")}
        />
        <div className="flex flex-col items-start text-left">
            <span className={clsx("font-header font-black tracking-widest text-[13px] transition-colors duration-300", !isHigh ? "text-white" : "text-gray-400 group-hover:text-gray-200")}>
                POTATO_MODE
            </span>
            <span className={clsx("font-tech text-[11px] tracking-wider transition-colors duration-300", !isHigh ? "text-alert-yellow" : "text-gray-400")}>
                PERFORMANCE
            </span>
        </div>
      </button>
    </div>
  );
};

// --- PRIMARY CALL TO ACTION ---
const InitializeButton = ({ onClick, isReady, progress }: { onClick: () => void; isReady: boolean; progress: number }) => (
  <button
    type="button"
    onClick={onClick}
    onMouseEnter={() => AudioSystem.playHover()}
    aria-label="Initialize system and enter MESOELFY_OS"
    className="boot-cta-glow group relative w-full h-[84px] overflow-hidden bg-black/90 border-2 border-primary-green transition-colors duration-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-green/60"
  >
    {/* Payload charge (fills with boot progress) */}
    <div
      aria-hidden="true"
      className="absolute inset-y-0 left-0 bg-gradient-to-r from-primary-green/10 via-primary-green/20 to-primary-green/35"
      style={{ width: `${progress}%`, transition: 'width 0.5s cubic-bezier(0.2,0.8,0.2,1)' }}
    />
    <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/15 to-transparent boot-sheen pointer-events-none" />
    {/* Hover wipe */}
    <div aria-hidden="true" className="absolute inset-0 bg-primary-green translate-y-full group-hover:translate-y-0 group-focus-visible:translate-y-0 transition-transform duration-300 ease-out" />

    <div className="absolute inset-0 flex items-center justify-between px-6 z-10">
      <div className="flex items-center gap-5">
        <Power size={32} strokeWidth={3} className="text-primary-green-light group-hover:text-black transition-colors duration-300 drop-shadow-[0_0_10px_rgba(120,246,84,0.7)] group-hover:drop-shadow-none" />
        <div className="flex flex-col items-start leading-none">
          <span className="font-header font-black text-[24px] tracking-[0.16em] text-white group-hover:text-black transition-colors duration-300 drop-shadow-[0_0_8px_rgba(120,246,84,0.45)] group-hover:drop-shadow-none">
            INITIALIZE_SYSTEM
          </span>
          <span className="font-tech font-bold text-[12px] tracking-[0.3em] mt-2 text-primary-green-light group-hover:text-black/80 transition-colors duration-300">
            {isReady ? 'NEURAL_LINK READY // JACK IN' : `PRIMING PAYLOAD // ${progress}%`}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="flex items-center gap-1.5 px-2.5 py-1.5 border border-primary-green/70 bg-black/60 text-primary-green-light font-tech font-bold text-[13px] tracking-[0.12em] group-hover:border-black/60 group-hover:bg-black/10 group-hover:text-black transition-colors duration-300">
          ENTER <CornerDownLeft size={14} strokeWidth={2.6} />
        </span>
        <div className="flex items-center">
          {[0, 1, 2].map(i => (
            <motion.div
              key={i}
              animate={{ opacity: [0.25, 1, 0.25] }}
              transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.18 }}
            >
              <ChevronRight size={22} strokeWidth={3} className="text-primary-green-light group-hover:text-black transition-colors duration-300 -ml-2" />
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  </button>
);

const DangerTriangle = () => (
  <motion.div
    initial={{ opacity: 0, scale: 0 }}
    animate={{ opacity: 1, scale: 1, y: [-14, 10, -14], color: ['#FF003C', '#eae747', '#FF003C'] }}
    transition={{
      y: { duration: 3, repeat: Infinity, ease: "easeInOut" },
      color: { duration: 2, repeat: Infinity, ease: "linear" },
      scale: { type: "spring", bounce: 0.5 },
      opacity: { duration: 0.5 }
    }}
    className="text-critical-red drop-shadow-[0_0_10px_rgba(255,0,60,0.6)]"
  >
    <AlertTriangle size={44} strokeWidth={2.5} />
  </motion.div>
);

const BootTerminal = ({ step, isBreaching, logsToShow, accent }: { step: number; isBreaching: boolean; logsToShow: ReturnType<typeof useBootSequence>['logsToShow']; accent: string }) => {
  const progress = BOOT_STEP_PROGRESS[step] ?? 100;
  return (
    <div className="w-full h-full bg-black/90 border overflow-hidden relative flex flex-col" style={{ borderColor: `${accent}66`, boxShadow: `0 0 30px ${accent}1F`, transition: 'border-color 0.4s ease, box-shadow 0.4s ease' }}>
      <BootHeader step={step} />
      <div className="relative flex-1 min-h-0">
        <DotGridBackground />
        <div className="relative z-10 px-4 py-1.5 flex flex-col font-tech">
          {logsToShow.map((line, i) => (
            <TypedLog
              key={i}
              text={line.text}
              color={line.color}
              speed={line.speed}
              showDots={line.hasDots}
              blinkCycles={line.blinkCycles}
              isActive={i === step && !isBreaching}
              isPast={i < step}
              stamp={formatBootStamp(i)}
              detail={line.detail}
              detailColor={line.detailColor}
            />
          ))}
        </div>
      </div>
      {/* Payload progress footer */}
      <div className="shrink-0 h-[30px] flex items-center gap-3 px-4 border-t font-tech text-[11px] tracking-[0.16em]" style={{ borderColor: `${accent}33` }}>
        <span className="text-gray-300">PAYLOAD</span>
        <div className="flex-1 h-[8px] bg-white/[0.06] overflow-hidden">
          <div
            className="h-full origin-left"
            style={{
              transform: `scaleX(${progress / 100})`,
              color: accent,
              backgroundImage: 'repeating-linear-gradient(90deg, currentColor 0 6px, transparent 6px 8px)',
              transition: 'transform 0.5s cubic-bezier(0.2,0.8,0.2,1), color 0.3s ease',
            }}
          />
        </div>
        <span className="tabular-nums font-bold w-[38px] text-right" style={{ color: accent }}>{progress}%</span>
      </div>
    </div>
  );
};

const HeroLogo = ({ step, sizeClass, ghostStyle }: { step: number; sizeClass: string; ghostStyle?: CSSProperties }) => (
  <div className="relative">
    <AsciiRenderer step={step} sizeClass={sizeClass} glow />
    {/* Chromatic glitch ghost */}
    <pre
      aria-hidden="true"
      className={clsx('boot-glitch absolute inset-0 m-0 font-mono font-bold leading-[0.95] whitespace-pre text-center select-none pointer-events-none text-[#BC86BA] mix-blend-screen', sizeClass)}
      style={ghostStyle}
    >
      {ASCII_GHOST}
    </pre>
  </div>
);

export const MatrixBootSequence = ({ onComplete, onBreachStart }: { onComplete: () => void, onBreachStart: () => void }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const graphicsMode = useStore((s) => s.graphicsMode);
  const setGraphicsMode = useStore((s) => s.setGraphicsMode);
  const openModal = useStore((s) => s.openModal);
  const activeModal = useStore((s) => s.activeModal);
  const reducedMotion = useReducedMotion() ?? false;
  const { layout, scale } = useStageScale();
  const { step, isBreaching, isReady, handleInitialize, logsToShow } = useBootSequence({ onComplete, onBreachStart });

  useMatrixRain(canvasRef, true, isBreaching, step, reducedMotion);

  // Hotkeys: Enter to launch, 4 to open the support modal
  useEffect(() => {
      const handleKey = (e: KeyboardEvent) => {
          if (activeModal !== 'none') return;
          if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
          if (e.key === 'Enter' && !isBreaching) {
              e.preventDefault();
              handleInitialize();
          } else if (e.key === '4') {
              AudioSystem.playSound('ui_menu_open');
              openModal('donate');
          }
      };
      window.addEventListener('keydown', handleKey);
      return () => window.removeEventListener('keydown', handleKey);
  }, [openModal, activeModal, isBreaching, handleInitialize]);

  const accent = accentForStep(step);
  const progress = BOOT_STEP_PROGRESS[step] ?? 100;
  const isWide = layout === 'wide';
  const stage = isWide ? WIDE_STAGE : COMPACT_STAGE;
  const openSupport = () => {
    AudioSystem.playSound('ui_menu_open');
    openModal('donate');
  };

  const supportButton = (
    <button
      type="button"
      onClick={openSupport}
      onMouseEnter={() => AudioSystem.playHover()}
      className="inline-flex items-center gap-1.5 text-[11px] text-gray-300 hover:text-primary-green-light font-tech tracking-[0.14em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
      title="Open Support / Tip Jar (Press 4)"
      aria-label="Open support and tip jar modal"
    >
      <Heart size={11} className="fill-current text-latent-purple-light" />
      <span>CMD_4: SUPPORT</span>
    </button>
  );

  return (
    <motion.div animate={{ backgroundColor: isBreaching ? "rgba(0,0,0,0)" : "rgba(0,0,0,1)" }} className="fixed inset-0 z-boot font-mono outline-none bg-black overflow-hidden">
      <BootStyles />

      <div className={clsx('absolute inset-0 transition-opacity duration-500', isBreaching ? 'opacity-0' : 'opacity-100')}>
        <canvas
          ref={canvasRef}
          className="absolute inset-0 pointer-events-none opacity-[0.32]"
          style={{
            background: 'transparent',
            maskImage: 'radial-gradient(ellipse 55% 50% at 50% 42%, rgba(0,0,0,0.25) 0%, #000 85%)',
            WebkitMaskImage: 'radial-gradient(ellipse 55% 50% at 50% 42%, rgba(0,0,0,0.25) 0%, #000 85%)',
          }}
        />
        <BootBackdrop accent={accent} />
      </div>

      {/* Fixed-size composition stage, scaled to fit the viewport */}
      <div
        className="absolute left-1/2 top-1/2"
        style={{
          width: stage.w,
          height: stage.h,
          transform: `translate(-50%, -50%) scale(${isBreaching ? scale * 1.08 : scale})`,
          filter: isBreaching ? 'blur(16px)' : 'none',
          opacity: isBreaching ? 0 : 1,
          transition: isBreaching ? 'transform 0.8s cubic-bezier(0.7, 0, 0.84, 0), opacity 0.5s ease-in, filter 0.5s ease-in' : 'none',
        }}
      >
        <BootTopBar step={step} accent={accent} compact={!isWide} onSkip={handleInitialize} />

        {isWide ? (
          <>
            {/* HERO: wordmark */}
            <div className="absolute left-0 right-0 top-[66px] flex flex-col items-center">
              <div className="flex items-center gap-10">
                <div className="w-11">{step >= 3 && <DangerTriangle />}</div>
                <HeroLogo step={step} sizeClass="text-[22px]" />
                <div className="w-11">{step >= 3 && <DangerTriangle />}</div>
              </div>
              <div className="mt-4 flex items-center gap-4 font-tech text-[14px] tracking-[0.42em] text-gray-200 select-none">
                <span className="h-px w-[150px]" style={{ background: `linear-gradient(90deg, transparent, ${accent})` }} />
                <span>NEURAL INTERFACE</span>
                <span style={{ color: accent }}>◆</span>
                <span>TWIN-STICK DEFENSE GRID</span>
                <span style={{ color: accent }}>◆</span>
                <span>PORTFOLIO_OS</span>
                <span className="h-px w-[150px]" style={{ background: `linear-gradient(270deg, transparent, ${accent})` }} />
              </div>
            </div>

            {/* LEFT COLUMN */}
            <div className="absolute left-10 top-[310px] w-[400px] flex flex-col gap-4">
              <DiagnosticsPanel step={step} accent={accent} />
              <HexDumpPanel accent={accent} />
            </div>

            {/* CENTER COLUMN: terminal + CTA */}
            <div className="absolute left-[470px] top-[310px] w-[660px] flex flex-col">
              <div className="h-[350px]">
                <BootTerminal step={step} isBreaching={isBreaching} logsToShow={logsToShow} accent={accent} />
              </div>
              <div className="mt-3.5">
                <InitializeButton onClick={handleInitialize} isReady={isReady} progress={progress} />
              </div>
              <div className="mt-2.5 flex items-center justify-center gap-3 font-tech text-[11px] tracking-[0.2em] text-gray-400">
                <span><span className="text-primary-green-light">[ENTER]</span> INITIALIZE</span>
                <span className="text-gray-600">·</span>
                <span>AUDIO ENGAGES ON START</span>
                <span className="text-gray-600">·</span>
                <span><span className="text-latent-purple-light">[4]</span> SUPPORT</span>
              </div>
            </div>

            {/* RIGHT COLUMN */}
            <div className="absolute right-10 top-[310px] w-[400px] flex flex-col gap-4">
              <ThreatScanPanel step={step} accent={accent} />
              <BootPanelFrame title="GRAPHICS_KERNEL" accent={accent} right={supportButton} bodyClassName="px-3.5 py-3 flex flex-col gap-3" className="h-[190px]" delay={0.28}>
                <GraphicsToggle mode={graphicsMode} setMode={setGraphicsMode} />
                <div className="flex flex-col gap-1 font-tech text-[11px] leading-snug tracking-[0.06em] text-gray-300">
                  <span><span className="text-primary-green-light font-bold">HIGH_VOLTAGE</span> — full shaders, particles &amp; glow</span>
                  <span><span className="text-alert-yellow font-bold">POTATO_MODE</span> — lean pipeline for low-end GPUs</span>
                </div>
              </BootPanelFrame>
            </div>

            {/* DEMOSCENE SINE SCROLLER */}
            <div className="absolute left-0 right-0 top-[790px] h-[66px]">
              <SineScroller text={SCROLLER_TEXT} width={WIDE_STAGE.w} height={66} />
            </div>

            {/* BOTTOM STATUS LINE */}
            <div className="absolute left-0 right-0 bottom-0 h-[36px] px-10 flex items-center justify-between border-t font-tech text-[11px] tracking-[0.2em] text-gray-400" style={{ borderColor: `${accent}26`, background: 'rgba(0,0,0,0.75)' }}>
              <span>© 2026 MESOELFY // ART · CODE · SIGNAL</span>
              <span>
                SECTOR_01 <span className="text-gray-600">//</span> ARENA HOSTILE <span className="text-gray-600">//</span>{' '}
                <span style={{ color: accent }}>{isReady ? 'AWAITING OPERATOR' : 'BOOTING…'}</span>
              </span>
              <span>REV 4.2.0 <span className="text-gray-600">//</span> 0x7F3A</span>
            </div>
          </>
        ) : (
          <div className="absolute left-0 right-0 top-[64px] bottom-6 px-10 flex flex-col items-center gap-5">
            <div className="flex items-center gap-4">
              <HeroLogo step={step} sizeClass="text-[9.5px]" />
            </div>
            <div className="w-full h-[350px] shrink-0">
              <BootTerminal step={step} isBreaching={isBreaching} logsToShow={logsToShow} accent={accent} />
            </div>
            <div className="w-full shrink-0">
              <InitializeButton onClick={handleInitialize} isReady={isReady} progress={progress} />
            </div>
            <div className="w-full flex flex-col gap-2 shrink-0">
              <div className="flex justify-end">{supportButton}</div>
              <GraphicsToggle mode={graphicsMode} setMode={setGraphicsMode} />
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
};
