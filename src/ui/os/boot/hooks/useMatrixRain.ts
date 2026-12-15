import { useEffect, useRef } from 'react';
import { useStore } from '@/engine/state/global/useStore';

const COL_W = 20;

/** Background glyph rain. Colour mix follows the boot narrative step (green → red → hijack orange → green → white). */
export const useMatrixRain = (
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  isVisible: boolean,
  isBreaching: boolean,
  step: number,
  reducedMotion = false
) => {
  const stepRef = useRef(step);

  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    if ((!isVisible && !isBreaching) || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let ypos: number[] = [];
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const cols = Math.ceil(canvas.width / COL_W);
      const next = new Array<number>(cols);
      for (let i = 0; i < cols; i++) next[i] = ypos[i] ?? Math.random() * -1000;
      ypos = next;
    };
    resize();
    window.addEventListener('resize', resize);

    const matrixEffect = () => {
      if (useStore.getState().graphicsMode === 'POTATO') {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = '14px "Courier New", monospace';

      const currentStep = stepRef.current;
      const speed = isBreaching ? 100 : 20;

      for (let ind = 0; ind < ypos.length; ind++) {
        const y = ypos[ind];
        const charSet = Math.random() > 0.5 ? 0x16a0 : 0x2200;
        const text = String.fromCharCode(charSet + Math.random() * 64);
        const rand = Math.random();

        // green → red (unsafe) → hijack orange (bypass) → green with caution-white sparks. No violet, no yellow.
        let color = '#2FD12A';
        if (currentStep === 3) {
          if (rand < 0.7) color = '#FF3B30';
        } else if (currentStep === 4) {
          if (rand >= 0.3) color = rand < 0.8 ? '#FF9F1A' : '#FF3B30';
        } else if (currentStep >= 6) {
          if (rand >= 0.75) color = '#E8EEF0';
        }

        ctx.fillStyle = color;
        ctx.fillText(text, ind * COL_W, y);

        if (y > canvas.height + Math.random() * 10000) ypos[ind] = 0;
        else ypos[ind] = y + speed;
      }
    };
    const interval = setInterval(matrixEffect, 50);
    return () => {
      clearInterval(interval);
      window.removeEventListener('resize', resize);
    };
  }, [isVisible, isBreaching, canvasRef, reducedMotion]);
};
