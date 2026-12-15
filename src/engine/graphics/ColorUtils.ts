import * as THREE from 'three';

/**
 * Zero-allocation (after first sight) hex colour parsing for raw ShaderMaterials.
 *
 * Raw ShaderMaterials write their output straight to the sRGB canvas (no
 * colorspace_fragment), so colours must be fed as display (sRGB) values.
 * `THREE.Color.set('#hex')` linearises them, which made every telegraph / particle
 * render darker and muddier than its hex. These helpers keep the hex values as-is
 * and cache the parse so per-frame callers never touch the regex path again.
 */
const MAX_CACHE = 512;
const cache = new Map<string, number>();
const fallback = new THREE.Color();

const hexNibble = (code: number): number => {
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 65 && code <= 70) return code - 55; // A-F
  if (code >= 97 && code <= 102) return code - 87; // a-f
  return -1;
};

const parse = (style: string): number => {
  const start = style.charCodeAt(0) === 35 ? 1 : 0; // '#'
  const len = style.length - start;
  if (len === 6 || len === 3) {
    let packed = 0;
    let ok = true;
    if (len === 6) {
      for (let i = 0; i < 6; i++) {
        const n = hexNibble(style.charCodeAt(start + i));
        if (n < 0) {
          ok = false;
          break;
        }
        packed = packed * 16 + n;
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const n = hexNibble(style.charCodeAt(start + i));
        if (n < 0) {
          ok = false;
          break;
        }
        packed = packed * 256 + n * 17;
      }
    }
    if (ok) return packed;
  }
  try {
    // Interpret the style string as already-display-space values (no conversion).
    fallback.setStyle(style, THREE.LinearSRGBColorSpace);
    const r = Math.round(THREE.MathUtils.clamp(fallback.r, 0, 1) * 255);
    const g = Math.round(THREE.MathUtils.clamp(fallback.g, 0, 1) * 255);
    const b = Math.round(THREE.MathUtils.clamp(fallback.b, 0, 1) * 255);
    return (r << 16) | (g << 8) | b;
  } catch {
    return 0xffffff;
  }
};

/** Packed 0xRRGGBB for a css hex colour (cached). */
export const hexToPacked = (style: string): number => {
  const hit = cache.get(style);
  if (hit !== undefined) return hit;
  const packed = parse(style);
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(style, packed);
  return packed;
};

export const packedR = (packed: number) => ((packed >> 16) & 255) / 255;
export const packedG = (packed: number) => ((packed >> 8) & 255) / 255;
export const packedB = (packed: number) => (packed & 255) / 255;

/** Writes display-space rgb (0..1) of `style` into `out` at `offset`. */
export const writeHexRGB = (style: string, out: Float32Array, offset: number) => {
  const p = hexToPacked(style);
  out[offset] = packedR(p);
  out[offset + 1] = packedG(p);
  out[offset + 2] = packedB(p);
};

/** Sets a THREE.Color to the raw (display-space) values of `style` without linearising. */
export const setDisplayColor = (color: THREE.Color, style: string): THREE.Color => {
  const p = hexToPacked(style);
  color.r = packedR(p);
  color.g = packedG(p);
  color.b = packedB(p);
  return color;
};
