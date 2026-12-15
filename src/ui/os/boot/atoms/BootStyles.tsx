/**
 * Boot-screen keyframes. Scoped `boot-` class names so nothing leaks into the dashboard.
 * Reduced motion is handled globally (globals.css shortens every animation), and the
 * `both` fill-modes below make every one-shot animation land on its final frame.
 */
const BOOT_CSS = `
@keyframes boot-bar-fill { from { transform: scaleX(0); } to { transform: scaleX(var(--boot-fill, 1)); } }
@keyframes boot-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes boot-rise-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes boot-hex-scroll { from { transform: translateY(0); } to { transform: translateY(-50%); } }
@keyframes boot-grid-scroll { from { transform: translateY(0); } to { transform: translateY(64px); } }
@keyframes boot-blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
@keyframes boot-sheen { 0% { transform: translateX(-120%) skewX(-20deg); } 55%, 100% { transform: translateX(320%) skewX(-20deg); } }
@keyframes boot-cta-glow {
  0%, 100% { box-shadow: 0 0 18px rgba(120,246,84,0.35), inset 0 0 18px rgba(120,246,84,0.10); }
  50% { box-shadow: 0 0 42px rgba(120,246,84,0.70), inset 0 0 26px rgba(120,246,84,0.22); }
}
@keyframes boot-glitch {
  0%, 86%, 100% { clip-path: inset(0 0 100% 0); transform: translate(0, 0); }
  87% { clip-path: inset(12% 0 70% 0); transform: translate(-6px, 0); }
  89% { clip-path: inset(48% 0 30% 0); transform: translate(7px, 0); }
  91% { clip-path: inset(70% 0 8% 0); transform: translate(-4px, 0); }
  93% { clip-path: inset(30% 0 52% 0); transform: translate(5px, 0); }
  95% { clip-path: inset(0 0 100% 0); transform: translate(0, 0); }
}
@keyframes boot-glitch-alt {
  0%, 90%, 100% { clip-path: inset(0 0 100% 0); transform: translate(0, 0); }
  91% { clip-path: inset(62% 0 22% 0); transform: translate(9px, 0); }
  93% { clip-path: inset(18% 0 64% 0); transform: translate(-7px, 0); }
  95% { clip-path: inset(40% 0 44% 0); transform: translate(4px, 0); }
  97% { clip-path: inset(0 0 100% 0); transform: translate(0, 0); }
}
@keyframes boot-ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
@keyframes boot-scanline { from { transform: translateY(-10vh); } to { transform: translateY(110vh); } }
@keyframes boot-ping { 0% { transform: scale(0.4); opacity: 0.9; } 100% { transform: scale(2.4); opacity: 0; } }

.boot-bar-fill { transform-origin: left center; animation: boot-bar-fill 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.boot-fade-in { animation: boot-fade-in 0.35s ease-out both; }
.boot-rise-in { animation: boot-rise-in 0.35s ease-out both; }
/* MEM_DUMP ticks one whole row (1/24 of a copy) per step, so rows never sit half-scrolled */
.boot-hex-scroll { animation: boot-hex-scroll 12s steps(24, end) infinite; }
.boot-grid-scroll { animation: boot-grid-scroll 1.6s linear infinite; }
.boot-blink { animation: boot-blink 1s steps(1) infinite; }
.boot-sheen { animation: boot-sheen 2.8s ease-in-out infinite; }
.boot-cta-glow { animation: boot-cta-glow 1.6s ease-in-out infinite; }
.boot-glitch { animation: boot-glitch 3.4s steps(1) infinite; }
.boot-glitch-alt { animation: boot-glitch-alt 4.6s steps(1) infinite; animation-delay: 1.3s; }
.boot-ticker { animation: boot-ticker 70s linear infinite; }
.boot-scanline { animation: boot-scanline 5.5s linear infinite; }
.boot-ping { animation: boot-ping 1.8s ease-out infinite; }

@media (prefers-reduced-motion: reduce) {
  .boot-hex-scroll, .boot-grid-scroll, .boot-sheen, .boot-cta-glow, .boot-glitch, .boot-glitch-alt, .boot-scanline, .boot-ping, .boot-blink,
  .boot-ticker { animation: none !important; }
}
`;

export const BootStyles = () => <style>{BOOT_CSS}</style>;
