/** Static content for the boot title screen (diagnostics, threat scan, hex dump, scroller). */

export interface DiagnosticRow {
  label: string;
  detail: string;
  /** Final bar fill, 0..1 */
  fill: number;
  /** Seconds after mount before the bar starts charging. */
  delay: number;
}

export const DIAGNOSTIC_ROWS: DiagnosticRow[] = [
  { label: 'CPU_CORE', detail: 'x86-QX // 16T', fill: 1, delay: 0.05 },
  { label: 'NEURAL_LACE', detail: 'v2.1 // 4096ch', fill: 1, delay: 0.2 },
  { label: 'LATENT_MEM', detail: '64TB // ECC', fill: 0.78, delay: 0.35 },
  { label: 'GPU_PIPELINE', detail: 'WEBGL2 // INST', fill: 1, delay: 0.5 },
  { label: 'AUDIO_DSP', detail: '48kHz // 32ch', fill: 1, delay: 0.65 },
  { label: 'PANEL_MATRIX', detail: '5/5 NODES', fill: 1, delay: 0.8 },
  { label: 'ARENA_RENDER', detail: 'ECS // 60Hz', fill: 0.86, delay: 0.95 },
];

export type ThreatPhase = 'scan' | 'hostile' | 'bypass' | 'clear';

export interface ThreatNode {
  id: string;
  addr: string;
  /** Radar blip position (0..100 in radar space) */
  x: number;
  y: number;
}

export const THREAT_NODES: ThreatNode[] = [
  { id: 'SENTINEL_01', addr: '0x1F4A', x: 68, y: 30 },
  { id: 'SENTINEL_02', addr: '0x2B90', x: 30, y: 62 },
  { id: 'ICE_WALL_7', addr: '0x7C13', x: 62, y: 70 },
  { id: 'TRACE_DAEMON', addr: '0xA0E2', x: 38, y: 28 },
];

export const threatPhaseForStep = (step: number): ThreatPhase => {
  if (step >= 5) return 'clear';
  if (step === 4) return 'bypass';
  if (step === 3) return 'hostile';
  return 'scan';
};

export const SCROLLER_TEXT =
  '   ★ MESOELFY_OS ★ NEURAL INTERFACE ONLINE ★ PRESS [ENTER] TO JACK IN ★ ' +
  'DEFEND THE PANELS · PURGE THE SWARM · DASH ON [SPACE] · OVERDRIVE ON [Q] · HOVER THE CORE TO REBOOT ★ ' +
  'GREETZ TO THE DEMOSCENE, THE KEYGEN MUSICIANS & EVERY NETRUNNER STILL BELIEVING IN THE WIRED ★ ' +
  'ART · CODE · SIGNAL — BUILT BY ELFY ★   ';

const HEX = '0123456789ABCDEF';
const SIGNATURE = 'MESOELFY_OS//NEURAL_LACE//LATENT_SPACE//SENTINEL//0xDEADC0DE//';

export interface HexRow {
  addr: string;
  bytes: string;
  ascii: string;
}

/** Deterministic pseudo-random memory dump (no Math.random → stable across renders). */
export const buildHexDump = (rows: number, bytesPerRow = 12, seed = 0x7f3a): HexRow[] => {
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
    s ^= s >>> 12;
    return s >>> 0;
  };
  const out: HexRow[] = [];
  for (let r = 0; r < rows; r++) {
    const base = 0x7f3a0000 + r * bytesPerRow;
    const embed = r % 3 === 1;
    let bytes = '';
    let ascii = '';
    const half = Math.floor(bytesPerRow / 2) - 1;
    for (let b = 0; b < bytesPerRow; b++) {
      let code: number;
      if (embed) {
        code = SIGNATURE.charCodeAt((r * 5 + b) % SIGNATURE.length);
      } else {
        code = next() & 0xff;
      }
      bytes += HEX[(code >> 4) & 0xf] + HEX[code & 0xf] + (b === half ? '  ' : ' ');
      ascii += code >= 0x21 && code <= 0x7e ? String.fromCharCode(code) : '.';
    }
    out.push({ addr: base.toString(16).toUpperCase(), bytes: bytes.trimEnd(), ascii });
  }
  return out;
};
