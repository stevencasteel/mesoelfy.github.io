export interface BootLogLine {
  /** Narrative line. NOTE: MetaManager matches these strings (favicon/title state) — keep the keywords intact. */
  text: string;
  color: string;
  speed: number;
  hasDots: boolean;
  blinkCycles?: number;
  /** dmesg-style follow-up line printed once the main line has typed out. */
  detail: string;
  detailColor: string;
}

export const LOG_DATA: BootLogLine[] = [
  { text: "> INITIALIZE NEURAL_LACE", color: "text-primary-green-light", speed: 18, hasDots: true, blinkCycles: 1, detail: "lace.ko loaded // 4096 synapse channels ......... OK", detailColor: "text-primary-green-dim" },
  { text: "> CONNECTED TO LATENT_SPACE.", color: "text-primary-green-light", speed: 14, hasDots: false, detail: "uplink 0x7F3A::latent // 12.4 Tb/s // jitter 0.2ms", detailColor: "text-primary-green-dim" },
  { text: "> MOUNT MESOELFY_CORE", color: "text-primary-green-light", speed: 18, hasDots: true, blinkCycles: 1, detail: "/dev/core0 mounted rw // 5 panels // 1 arena .... OK", detailColor: "text-primary-green-dim" },
  { text: "> ⚠ UNSAFE CONNECTION DETECTED ⚠", color: "text-critical-red", speed: 14, hasDots: false, detail: "sentinel trace active // 3 hostile ICE nodes on bus", detailColor: "text-critical-red/80" },
  { text: "> BYPASSING SENTINEL_NODES", color: "text-latent-purple-light", speed: 18, hasDots: true, detail: "injecting payload 0xDEADC0DE // spoofing handshake", detailColor: "text-latent-purple-light/80" },
  { text: "> DECRYPTED.", color: "text-primary-green-light", speed: 14, hasDots: false, detail: "aes-xts keys rotated // sentinels neutralized ... OK", detailColor: "text-primary-green-dim" },
  { text: "> ⚠ PROCEED WITH CAUTION ⚠", color: "text-alert-yellow", speed: 14, hasDots: false, detail: "arena hostile // press [ENTER] to initialize system", detailColor: "text-alert-yellow/80" },
];

/**
 * Step schedule (ms after the boot screen mounts). The whole narrative resolves in ~3.4s so a
 * first-time visitor sees a fully populated title screen almost immediately; the INITIALIZE
 * call-to-action is live from the very first frame (it doubles as "skip").
 */
export const BOOT_STEP_TIMES = [0, 420, 950, 1600, 2250, 2850, 3400] as const;

/** Overall payload progress shown per step (terminal footer + CTA charge bar). */
export const BOOT_STEP_PROGRESS = [9, 24, 41, 55, 73, 91, 100] as const;

/** Delay between the INITIALIZE click and handing off to the dashboard. */
export const BOOT_COMPLETION_DELAY = 500;

/** dmesg-style timestamp for a step (seconds with 3 decimals). */
export const formatBootStamp = (step: number): string => {
  const ms = BOOT_STEP_TIMES[Math.max(0, Math.min(BOOT_STEP_TIMES.length - 1, step))] ?? 0;
  return (ms / 1000).toFixed(3).padStart(7, ' ');
};
