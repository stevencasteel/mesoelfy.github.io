import { useState, useEffect } from 'react';
import { clsx } from 'clsx';

interface TypedLogProps {
  text: string;
  color: string;
  speed: number;
  showDots: boolean;
  blinkCycles?: number;
  isActive: boolean;
  isPast: boolean;
  stamp?: string;
  detail?: string;
  detailColor?: string;
}

/** One dmesg-style boot line: [stamp] typed text (+dots) and an indented detail line once typed. */
export const TypedLog = ({ text, color, speed = 20, showDots = false, blinkCycles = 0, isActive = false, isPast = false, stamp, detail, detailColor }: TypedLogProps) => {
  const [typed, setTyped] = useState(0);

  useEffect(() => {
    if (isPast) return;
    const interval = setInterval(() => {
      setTyped((n) => {
        if (n >= text.length) {
          clearInterval(interval);
          return n;
        }
        return n + 1;
      });
    }, speed);
    return () => clearInterval(interval);
  }, [text, speed, isPast]);

  const count = isPast ? text.length : typed;
  const isDoneTyping = count >= text.length;
  const showBlinking = isDoneTyping && showDots && isActive && blinkCycles > 0;
  const showSolid = isDoneTyping && showDots && (isPast || (isActive && blinkCycles === 0));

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
