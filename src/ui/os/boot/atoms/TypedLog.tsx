import { useState, useEffect, useRef } from 'react';
import { clsx } from 'clsx';

interface TypedLogProps {
  index: number;
  text: string;
  color: string;
  /** Milliseconds per character. */
  speed: number;
  showDots: boolean;
  blinkCycles?: number;
  /** The line the cursor sits on (latest line on screen). */
  isActive: boolean;
  /** Already fully printed: render the whole text immediately. */
  isPast: boolean;
  stamp?: string;
  detail?: string;
  detailColor?: string;
  /** Fired once, when the text has fully typed out. */
  onTyped?: (index: number) => void;
}

const clockNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * One dmesg-style boot line: [stamp] typed text (+dots) and an indented detail line once typed.
 * Typing is time-based (chars = elapsed / speed), so a throttled main thread skips ahead instead
 * of falling behind the boot schedule; completion is reported to the sequence via `onTyped`.
 */
export const TypedLog = ({ index, text, color, speed = 20, showDots = false, blinkCycles = 0, isActive = false, isPast = false, stamp, detail, detailColor, onTyped }: TypedLogProps) => {
  const [typed, setTyped] = useState(0);
  const onTypedRef = useRef(onTyped);
  const reportedRef = useRef(false);

  useEffect(() => {
    onTypedRef.current = onTyped;
  }, [onTyped]);

  const count = isPast ? text.length : typed;
  const isDoneTyping = count >= text.length;

  useEffect(() => {
    if (isPast) return;
    const start = clockNow();
    const tick = () => {
      const n = Math.min(text.length, Math.floor((clockNow() - start) / Math.max(1, speed)) + 1);
      setTyped((prev) => (n > prev ? n : prev));
      if (n >= text.length) clearInterval(interval);
    };
    const interval = setInterval(tick, 16);
    tick();
    return () => clearInterval(interval);
  }, [text, speed, isPast]);

  useEffect(() => {
    if (!isDoneTyping || reportedRef.current) return;
    reportedRef.current = true;
    onTypedRef.current?.(index);
  }, [isDoneTyping, index]);

  const showBlinking = isDoneTyping && showDots && isActive && blinkCycles > 0;
  const showSolid = isDoneTyping && showDots && !showBlinking;

  return (
    <div className="shrink-0">
      <div className={clsx('whitespace-nowrap flex items-center h-[20px] text-[15px] font-bold tracking-[0.04em]', color)}>
        {stamp && <span className="text-gray-500 font-normal text-[12px] mr-2.5 tabular-nums">[{stamp}]</span>}
        <span>{text.substring(0, count)}</span>

        {showBlinking && (
          <span className="flex">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="animate-pulse"
                style={{ animationIterationCount: blinkCycles, animationDuration: '0.8s', animationDelay: `${i * 0.15}s` }}
              >
                .
              </span>
            ))}
          </span>
        )}
        {showSolid && <span>...</span>}
        {isActive && <span className="ml-1.5 boot-blink inline-block w-[9px] h-[15px] bg-current" aria-hidden="true" />}
      </div>
      {detail && (
        <div
          className={clsx('h-[15px] leading-[15px] whitespace-nowrap text-[12px] tracking-[0.03em] pl-[76px] transition-opacity duration-300', detailColor ?? 'text-gray-400', isDoneTyping ? 'opacity-100' : 'opacity-0')}
        >
          <span className="text-gray-600 mr-1.5">└─</span>
          {detail}
        </div>
      )}
    </div>
  );
};
