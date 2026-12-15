import { THREAT_NODES } from './bootContent';

export interface BootLogLine {
  /** Narrative line. NOTE: MetaManager matches these strings (favicon/title state) — keep the keywords intact. */
  text: string;
  color: string;
  /** Milliseconds per typed character (time-based: a busy main thread skips ahead, never slows down). */
  speed: number;
  hasDots: boolean;
  blinkCycles?: number;
  /** dmesg-style follow-up line printed once the main line has typed out. */
  detail: string;
  detailColor: string;
}

/** Hostile ICE nodes on the bus — derived from the THREAT_SCAN contact list so the log and the panel always agree. */
export const BOOT_ICE_NODE_COUNT = THREAT_NODES.length;

export const LOG_DATA: BootLogLine[] = [
  { text: "> INITIALIZE NEURAL_LACE", color: "text-primary-green-light", speed: 13, hasDots: true, blinkCycles: 1, detail: "lace.ko loaded // 4096 synapse channels ......... OK", detailColor: "text-primary-green-dim" },
  { text: "> CONNECTED TO LATENT_SPACE.", color: "text-primary-green-light", speed: 11, hasDots: false, detail: "uplink 0x7F3A::latent // 12.4 Tb/s // jitter 0.2ms", detailColor: "text-primary-green-dim" },
  { text: "> MOUNT MESOELFY_CORE", color: "text-primary-green-light", speed: 13, hasDots: true, blinkCycles: 1, detail: "/dev/core0 mounted rw // 5 panels // 1 arena .... OK", detailColor: "text-primary-green-dim" },
  { text: "> ⚠ UNSAFE CONNECTION DETECTED ⚠", color: "text-[#FF3B30]", speed: 11, hasDots: false, detail: `sentinel trace active // ${BOOT_ICE_NODE_COUNT} hostile ICE nodes on bus`, detailColor: "text-[#FF3B30]/80" },
  { text: "> BYPASSING SENTINEL_NODES", color: "text-[#FFB000]", speed: 13, hasDots: true, detail: "injecting payload 0xDEADC0DE // spoofing handshake", detailColor: "text-[#FFB000]/80" },
  { text: "> DECRYPTED.", color: "text-primary-green-light", speed: 11, hasDots: false, detail: `aes-xts keys rotated // ${BOOT_ICE_NODE_COUNT}/${BOOT_ICE_NODE_COUNT} ICE nodes neutralized . OK`, detailColor: "text-primary-green-dim" },
  { text: "> ⚠ PROCEED WITH CAUTION ⚠", color: "text-alert-yellow", speed: 11, hasDots: false, detail: "arena hostile // press [ENTER] to initialize system", detailColor: "text-alert-yellow/80" },
];

export const BOOT_LINE_COUNT = LOG_DATA.length;

/**
 * Earliest start (ms after the boot screen mounts) of each narrative line. A line never starts
 * before the previous one has finished typing (+ BOOT_LINE_GAP), so on a slow machine the
 * schedule stretches instead of overlapping. Nominally the whole narrative has typed out ~3s
 * after mount; the INITIALIZE call-to-action is live from the very first frame (it doubles as "skip").
 */
export const BOOT_STEP_TIMES = [0, 380, 800, 1280, 1760, 2200, 2620] as const;

/** Minimum pause between one line finishing and the next one starting. */
export const BOOT_LINE_GAP = 90;

/**
 * Payload progress indexed by the number of lines that have FULLY typed (0..7). Every progress
 * readout (top bar phase count, terminal footer, CTA charge) derives from that same count, so
 * nothing reads 100% / 7-of-7 while a line is still typing.
 */
const PROGRESS_BY_COMPLETED = [3, 12, 26, 41, 55, 72, 88, 100] as const;

export const progressForCompleted = (completed: number): number =>
  PROGRESS_BY_COMPLETED[Math.max(0, Math.min(PROGRESS_BY_COMPLETED.length - 1, completed))];

/** Delay between the INITIALIZE click and handing off to the dashboard. */
export const BOOT_COMPLETION_DELAY = 500;

/** dmesg-style timestamp (seconds with 3 decimals) for a line that started `ms` after mount. */
export const formatBootStamp = (ms: number): string => (Math.max(0, ms) / 1000).toFixed(3).padStart(7, ' ');
