import { ServiceLocator } from '@/engine/services/ServiceLocator';
import type { TimeSystem } from '@/engine/systems/TimeSystem';

/**
 * UI-side game clock.
 *
 * HUD "beats" (panel jolts, score pops, stage / phase callouts) are timed in *simulation* seconds
 * so they follow game time: they freeze while the sim is paused (menus, hit-stop) and stay in sync
 * with fixed-step simulation. Falls back to wall-clock seconds before the engine exists.
 */
export const getSimTime = (): number => {
  try {
    const time = ServiceLocator.getSystem<TimeSystem>('TimeSystem');
    if (time && Number.isFinite(time.elapsedTime)) return time.elapsedTime;
  } catch {
    // Engine not booted yet
  }
  return typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
};

/** Return `true` to keep ticking, `false` when the beat has finished. */
export type SimBeatTask = (simNow: number) => boolean;

const tasks: SimBeatTask[] = [];
let rafId = 0;

const loop = () => {
  rafId = 0;
  const now = getSimTime();
  for (let i = tasks.length - 1; i >= 0; i--) {
    let keep = false;
    try {
      keep = tasks[i](now);
    } catch {
      keep = false;
    }
    if (!keep) {
      // swap-remove (no allocation)
      tasks[i] = tasks[tasks.length - 1];
      tasks.pop();
    }
  }
  if (tasks.length > 0) rafId = requestAnimationFrame(loop);
};

/**
 * One shared requestAnimationFrame loop for every HUD beat. It only runs while at least one
 * beat is alive, so an idle HUD costs nothing.
 */
export const SimBeat = {
  start(task: SimBeatTask) {
    if (typeof window === 'undefined') return;
    if (tasks.indexOf(task) === -1) tasks.push(task);
    if (!rafId) rafId = requestAnimationFrame(loop);
  },
  stop(task: SimBeatTask) {
    const i = tasks.indexOf(task);
    if (i === -1) return;
    tasks[i] = tasks[tasks.length - 1];
    tasks.pop();
  },
};

/** Reduced-motion check that is safe during static export (no window on the server). */
export const prefersReducedMotion = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};
