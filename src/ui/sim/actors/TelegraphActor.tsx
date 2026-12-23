import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { hexToPacked, packedR, packedG, packedB, writeHexRGB } from '@/engine/graphics/ColorUtils';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { PALETTE } from '@/engine/config/Palette';
import { INSTANCED_VERT, BEAM_FRAG, EMITTER_FRAG, TETHER_FRAG, RING_FRAG, LANE_FRAG, MAX_PIPS, SOCKET_EXT } from './telegraphShaders';

const MAX_BEAMS = 32;
const MAX_TETHERS = 48;
const MAX_RINGS = 64;
const MAX_EDGE_CHEVRONS = 24;
const MAX_LANES = 16;

// Spawn-warning edge chevrons: a marker within this fraction of the screen (per axis, measured
// from the edge) also gets an inward-pointing chevron pinned to that screen border
const EDGE_ZONE = 0.15;
const CHEVRON_SIZE = 1.5;

/**
 * ARENA SAFE AREA (screen pixels): the HUD header (top bar + stage strip) and the footer log
 * strip are DOM layers above the canvas. Warnings are clamped inside this area so a spawn marker
 * is never sliced in half by the header / footer.
 */
const SAFE_TOP_PX = 84;
const SAFE_BOTTOM_PX = 38;
const SAFE_SIDE_PX = 8;
/** Spawn markers whose centres land within this distance (world units) merge into one marker. */
const MERGE_DIST = 1.5;


const TELEGRAPH_Z = 0.35;
// Behind every opaque enemy body (z ~ 0) and its dark outline shell (pushed back ~6 units)
const BEAM_Z = -8;

// Lethal beam corridor half-width used by the AI hit tests (~0.7..0.85). Warning lanes are drawn
// on this edge so the player reads the real hazard lane.
const LETHAL_HALF_WIDTH = 0.8;
/** Emitter glyph half-size (world units). */
const EMITTER_SIZE = 1.05;

const createInstancedQuad = (maxCount: number) => {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4));
  geo.setAttribute('aClear', new THREE.InstancedBufferAttribute(new Float32Array(maxCount), 1));
  return geo;
};

/** Premultiplied "over": warnings carry a dark contrast keyline under their colour. */
const PREMULTIPLIED_OVER = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;

const createTelegraphMaterial = (fragmentShader: string, depthTest = false) =>
  new THREE.ShaderMaterial({
    vertexShader: INSTANCED_VERT,
    fragmentShader,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    // Beams pass UNDER enemy bodies (depth-tested at BEAM_Z): a laser never recolours or whites
    // out the silhouette it crosses, and the boss keeps its outline while firing.
    depthTest,
    side: THREE.DoubleSide,
    ...PREMULTIPLIED_OVER,
  });

// --- Ring styles ---
const RING_STYLE_PORTAL = 0;
const RING_STYLE_SHIELD = 1;
const RING_STYLE_SIPHON = 2;
const RING_STYLE_EDGE_CHEVRON = 3;
const RING_STYLE_BOSS_CHARGE = 4;
const RING_STYLE_ECHO = 5;
const TETHER_STYLE_LINK = 0;
const TETHER_STYLE_SOCKET = 1;
const SHIELD_HEX = PALETTE.COBALT.LIGHT;
const SIPHON_HEX = PALETTE.HIJACK;
const WHITE_HEX = PALETTE.MONO.WHITE;
const SIPHON_PACKED = hexToPacked(SIPHON_HEX);
const SHIELD_PACKED = hexToPacked(SHIELD_HEX);

const isSiphonHex = (hex: string) => {
  const p = hexToPacked(hex);
  return p === SIPHON_PACKED;
};

/** Cyan-ish hue (player identity: the dash slipstream). */
const isCyanHex = (hex: string) => {
  const p = hexToPacked(hex);
  const r = packedR(p);
  const g = packedG(p);
  const b = packedB(p);
  return b > 0.7 && g > 0.7 && r < 0.45;
};

const writeSegmentMatrix = (
  imArray: Float32Array,
  index: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  z: number
): number => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const safeLen = len > 1e-4 ? len : 0.001;
  const cos = dx / safeLen;
  const sin = dy / safeLen;
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;

  const o = index * 16;
  imArray[o + 0] = cos * safeLen;
  imArray[o + 1] = sin * safeLen;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = -sin * width;
  imArray[o + 5] = cos * width;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = mx;
  imArray[o + 13] = my;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;

  return safeLen;
};

const writeCircleMatrix = (
  imArray: Float32Array,
  index: number,
  x: number,
  y: number,
  radius: number,
  z: number
) => {
  const d = Math.max(0.05, radius * 2);
  const o = index * 16;
  imArray[o + 0] = d;
  imArray[o + 1] = 0;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = 0;
  imArray[o + 5] = d;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = x;
  imArray[o + 13] = y;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;
};

/** Rotated square instance (local +y = (dirX, dirY)), `size` = full edge length. */
const writeOrientedMatrix = (
  imArray: Float32Array,
  index: number,
  x: number,
  y: number,
  dirX: number,
  dirY: number,
  size: number,
  z: number
) => {
  const o = index * 16;
  imArray[o + 0] = dirY * size;
  imArray[o + 1] = -dirX * size;
  imArray[o + 2] = 0;
  imArray[o + 3] = 0;

  imArray[o + 4] = dirX * size;
  imArray[o + 5] = dirY * size;
  imArray[o + 6] = 0;
  imArray[o + 7] = 0;

  imArray[o + 8] = 0;
  imArray[o + 9] = 0;
  imArray[o + 10] = 1;
  imArray[o + 11] = 0;

  imArray[o + 12] = x;
  imArray[o + 13] = y;
  imArray[o + 14] = z;
  imArray[o + 15] = 1;
};

const flushInstancedBuffers = (mesh: THREE.InstancedMesh, count: number, withClear = false) => {
  mesh.count = count;
  if (count === 0) return;

  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;

  const colorAttr = mesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
  colorAttr.clearUpdateRanges();
  colorAttr.addUpdateRange(0, count * 3);
  colorAttr.needsUpdate = true;

  const metaAttr = mesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute;
  metaAttr.clearUpdateRanges();
  metaAttr.addUpdateRange(0, count * 4);
  metaAttr.needsUpdate = true;

  if (withClear) {
    const clearAttr = mesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute;
    clearAttr.clearUpdateRanges();
    clearAttr.addUpdateRange(0, count);
    clearAttr.needsUpdate = true;
  }
};

/** Rendered quad width per beam phase (world units): warnings draw the whole lethal lane. */
const beamQuadWidth = (phase: 'locking' | 'locked' | 'firing', width: number) => {
  if (phase === 'firing') return Math.max(1.0, width) * 2.4;
  return (LETHAL_HALF_WIDTH + 0.3) * 2;
};

/**
 * Distance from (x, y) along the unit direction (dx, dy) until the ray leaves the [-hw,hw]x[-hh,hh]
 * rect (0 if it never enters it). Used so the countdown sweep spans the ON-SCREEN part of a lane.
 */
const rayExitDistance = (x: number, y: number, dx: number, dy: number, hw: number, hh: number) => {
  let tMin = 0;
  let tMax = 1e6;
  if (Math.abs(dx) > 1e-6) {
    const t1 = (-hw - x) / dx;
    const t2 = (hw - x) / dx;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (x < -hw || x > hw) return 0;
  if (Math.abs(dy) > 1e-6) {
    const t1 = (-hh - y) / dy;
    const t2 = (hh - y) / dy;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (y < -hh || y > hh) return 0;
  return tMax > tMin ? tMax : 0;
};

// --- Spawn-marker clustering scratch (zero allocation) ---
const clX = new Float32Array(MAX_RINGS);
const clY = new Float32Array(MAX_RINGS);
const clSumX = new Float32Array(MAX_RINGS);
const clSumY = new Float32Array(MAX_RINGS);
const clCount = new Float32Array(MAX_RINGS);
const clProgress = new Float32Array(MAX_RINGS);
const clOpacity = new Float32Array(MAX_RINGS);
const clRadius = new Float32Array(MAX_RINGS);
/** Colour of the enemy a marker announces; white once a cluster mixes types. */
const clColor: string[] = [];
const ringStyleScratch = new Int8Array(MAX_RINGS);
const tetherSiphonScratch = new Uint8Array(MAX_TETHERS);

export const TelegraphActor = () => {
  const beamRef = useRef<THREE.InstancedMesh>(null);
  const emitterRef = useRef<THREE.InstancedMesh>(null);
  const tetherRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const laneRef = useRef<THREE.InstancedMesh>(null);

  const pool = useMemo(
    () => ({
      beamGeo: createInstancedQuad(MAX_BEAMS),
      beamMat: createTelegraphMaterial(BEAM_FRAG, true),
      emitterGeo: createInstancedQuad(MAX_BEAMS),
      emitterMat: createTelegraphMaterial(EMITTER_FRAG),
      tetherGeo: createInstancedQuad(MAX_TETHERS),
      tetherMat: createTelegraphMaterial(TETHER_FRAG),
      ringGeo: createInstancedQuad(MAX_RINGS + MAX_EDGE_CHEVRONS),
      ringMat: createTelegraphMaterial(RING_FRAG),
      laneGeo: createInstancedQuad(MAX_LANES),
      laneMat: createTelegraphMaterial(LANE_FRAG),
    }),
    []
  );

  useEffect(() => {
    return () => {
      pool.beamGeo.dispose();
      pool.beamMat.dispose();
      pool.emitterGeo.dispose();
      pool.emitterMat.dispose();
      pool.tetherGeo.dispose();
      pool.tetherMat.dispose();
      pool.ringGeo.dispose();
      pool.ringMat.dispose();
      pool.laneGeo.dispose();
      pool.laneMat.dispose();
    };
  }, [pool]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    pool.beamMat.uniforms.uTime.value = t;
    pool.emitterMat.uniforms.uTime.value = t;
    pool.tetherMat.uniforms.uTime.value = t;
    pool.ringMat.uniforms.uTime.value = t;
    pool.laneMat.uniforms.uTime.value = t;

    const halfW = ViewportHelper.viewport.width > 2 ? ViewportHelper.viewport.width * 0.5 : 20;
    const halfH = ViewportHelper.viewport.height > 2 ? ViewportHelper.viewport.height * 0.5 : 11.25;
    const screenH = ViewportHelper.screenSize.height > 2 ? ViewportHelper.screenSize.height : 900;
    const pxToWorld = (halfH * 2) / screenH;
    const bossOn = WorldFX.bossActive === 1;

    // 1. Beams (Splicer & Boss lasers): lanes first, firing beams on top, + emitter glyphs
    const beamMesh = beamRef.current;
    const emitterMesh = emitterRef.current;
    if (beamMesh && emitterMesh) {
      const beams = TelegraphBuffer.beams;
      const total = Math.min(beams.length, MAX_BEAMS);
      let count = 0;
      let emitters = 0;
      if (total > 0) {
        const im = beamMesh.instanceMatrix.array as Float32Array;
        const extras = (beamMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (beamMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const clears = (beamMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute).array as Float32Array;
        const eIm = emitterMesh.instanceMatrix.array as Float32Array;
        const eMetas = (emitterMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const bossClear = WorldFX.bossRadius * 1.04;

        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < total; i++) {
            const b = beams[i];
            const firing = b.phase === 'firing';
            if ((pass === 0) === firing) continue;
            const quadW = beamQuadWidth(b.phase, b.width);
            const z = BEAM_Z + (firing ? 0.06 : 0.04);
            const len = writeSegmentMatrix(im, count, b.x1, b.y1, b.x2, b.y2, quadW, z);
            const dirX = (b.x2 - b.x1) / len;
            const dirY = (b.y2 - b.y1) / len;

            // Beams fired from the boss centre emerge from its armour rim (silhouette never whites
            // out); with emitters already on the rim (contract 6) only a small clearance remains
            let clear = 0.35;
            if (bossOn) {
              const dx = b.x1 - WorldFX.bossX;
              const dy = b.y1 - WorldFX.bossY;
              if (dx * dx + dy * dy < 1.0) clear = bossClear;
            }
            clears[count] = clear;

            const visible = rayExitDistance(b.x1, b.y1, dirX, dirY, halfW, halfH);
            const e = count * 3;
            extras[e] = Math.max(clear + 2, Math.min(len, visible > 0 ? visible : len));
            extras[e + 1] = Math.max(LETHAL_HALF_WIDTH, firing ? b.width * 0.5 : LETHAL_HALF_WIDTH);
            extras[e + 2] = 0;

            const m = count * 4;
            // contract 6: opacity carries the phase progress for 'locking' / 'locked'
            metas[m] = Math.max(0, Math.min(1, b.opacity));
            metas[m + 1] = b.phase === 'locking' ? 0 : b.phase === 'locked' ? 1 : 2;
            metas[m + 2] = len;
            metas[m + 3] = quadW;
            count++;

            // Emitter glyph at the lane's root (on the boss rim for centre-anchored boss beams)
            if (emitters < MAX_BEAMS) {
              const ex = b.x1 + dirX * (clear > 0.5 ? clear : 0);
              const ey = b.y1 + dirY * (clear > 0.5 ? clear : 0);
              const size = firing ? EMITTER_SIZE * 1.2 : EMITTER_SIZE;
              writeOrientedMatrix(eIm, emitters, ex, ey, dirX, dirY, size * 2, TELEGRAPH_Z + 0.05);
              const em = emitters * 4;
              eMetas[em] = metas[m];
              eMetas[em + 1] = metas[m + 1];
              eMetas[em + 2] = size;
              eMetas[em + 3] = 0;
              emitters++;
            }
          }
        }
      }
      flushInstancedBuffers(beamMesh, count, true);
      flushInstancedBuffers(emitterMesh, emitters);
    }

    // 2. Tethers (Aegis Shield Links, Leech hijack drains, dash slipstream)
    const tethers = TelegraphBuffer.tethers;
    const tetherCount = Math.min(tethers.length, MAX_TETHERS);
    for (let i = 0; i < tetherCount; i++) tetherSiphonScratch[i] = isSiphonHex(tethers[i].color) ? 1 : 0;
    const tetherMesh = tetherRef.current;
    if (tetherMesh) {
      if (tetherCount > 0) {
        const im = tetherMesh.instanceMatrix.array as Float32Array;
        const colors = (tetherMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (tetherMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < tetherCount; i++) {
          const tr = tethers[i];
          // Hijack drains (yellow) plug into a socket glyph drawn just past the panel anchor
          const socket = tetherSiphonScratch[i] === 1;
          const quadW = socket ? 1.0 : 0.36;
          const dx = tr.x2 - tr.x1;
          const dy = tr.y2 - tr.y1;
          const linkLen = Math.hypot(dx, dy);
          let ex = tr.x2;
          let ey = tr.y2;
          if (socket && linkLen > 1e-4) {
            ex += (dx / linkLen) * SOCKET_EXT;
            ey += (dy / linkLen) * SOCKET_EXT;
          }
          writeSegmentMatrix(im, i, tr.x1, tr.y1, ex, ey, quadW, TELEGRAPH_Z + 0.02);
          // hijack = yellow whatever shade the logic passes; links keep their own hue
          writeHexRGB(socket ? SIPHON_HEX : tr.color, colors, i * 3);

          const m = i * 4;
          metas[m] = tr.opacity;
          metas[m + 1] = socket ? TETHER_STYLE_SOCKET : TETHER_STYLE_LINK;
          metas[m + 2] = Math.max(0.3, linkLen);
          metas[m + 3] = quadW;
        }
      }
      flushInstancedBuffers(tetherMesh, tetherCount);
    }

    // 3. Rings: spawn markers (clamped into the safe area, merged, white/red), shields, siphons,
    //    boss wind-up rings + border chevrons
    const ringMesh = ringRef.current;
    if (ringMesh) {
      const rings = TelegraphBuffer.rings;
      const ringCount = Math.min(rings.length, MAX_RINGS);
      let count = 0;
      if (ringCount > 0) {
        const im = ringMesh.instanceMatrix.array as Float32Array;
        const colors = (ringMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (ringMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;
        const clears = (ringMesh.geometry.getAttribute('aClear') as THREE.InstancedBufferAttribute).array as Float32Array;

        const safeTop = halfH - SAFE_TOP_PX * pxToWorld;
        const safeBottom = -halfH + SAFE_BOTTOM_PX * pxToWorld;
        const safeSide = halfW - SAFE_SIDE_PX * pxToWorld;

        // a) classify every ring (structure first: a ring on a tether endpoint belongs to that link)
        for (let i = 0; i < ringCount; i++) {
          const r = rings[i];
          let style = RING_STYLE_PORTAL;
          for (let k = 0; k < tetherCount; k++) {
            const tr = tethers[k];
            const siphon = tetherSiphonScratch[k] === 1;
            if (siphon && Math.abs(tr.x1 - r.x) + Math.abs(tr.y1 - r.y) < 0.02) {
              style = RING_STYLE_SIPHON;
              break;
            }
            if (!siphon && Math.abs(tr.x2 - r.x) + Math.abs(tr.y2 - r.y) < 0.02) {
              style = RING_STYLE_SHIELD;
              break;
            }
          }
          if (style === RING_STYLE_PORTAL) {
            const p = hexToPacked(r.color);
            if (p === SHIELD_PACKED) style = RING_STYLE_SHIELD;
            else if (p === SIPHON_PACKED) style = RING_STYLE_SIPHON;
          }
          if (style === RING_STYLE_PORTAL && bossOn) {
            const bx = r.x - WorldFX.bossX;
            const by = r.y - WorldFX.bossY;
            if (bx * bx + by * by < 0.64) style = RING_STYLE_BOSS_CHARGE;
          }
          if (style === RING_STYLE_PORTAL && i > 0) {
            // Inner echo of the portal pushed just before it (boss spawn double ring)
            const prev = rings[i - 1];
            if (Math.abs(prev.x - r.x) + Math.abs(prev.y - r.y) < 0.01 && prev.radius > r.radius) style = RING_STYLE_ECHO;
          }
          ringStyleScratch[i] = style;
        }

        // b) non-portal rings draw where they are (a portal's inner echo follows its clamped portal)
        for (let i = 0; i < ringCount; i++) {
          const style = ringStyleScratch[i];
          if (style === RING_STYLE_PORTAL) continue;
          const r = rings[i];
          const drawR = style === RING_STYLE_SHIELD ? r.radius * 1.12 : r.radius;
          let x = r.x;
          let y = r.y;
          if (style === RING_STYLE_ECHO) {
            const parentR = rings[i - 1].radius * 1.18;
            x = Math.max(-safeSide + parentR, Math.min(safeSide - parentR, x));
            y = Math.max(safeBottom + parentR, Math.min(safeTop - parentR, y));
          }
          writeCircleMatrix(im, count, x, y, drawR, TELEGRAPH_Z);
          if (style === RING_STYLE_SHIELD || style === RING_STYLE_SIPHON) {
            writeHexRGB(style === RING_STYLE_SIPHON ? SIPHON_HEX : r.color, colors, count * 3);
          } else {
            writeHexRGB(WHITE_HEX, colors, count * 3);
          }
          const m = count * 4;
          metas[m] = r.opacity;
          metas[m + 1] = r.progress;
          metas[m + 2] = style;
          metas[m + 3] = drawR * 2;
          clears[count] = 1;
          count++;
        }

        // c) spawn markers: clamp each into the arena safe area, merge neighbours into one marker
        let clusters = 0;
        for (let i = 0; i < ringCount; i++) {
          if (ringStyleScratch[i] !== RING_STYLE_PORTAL) continue;
          const r = rings[i];
          const R = r.radius * 1.18;
          const x = Math.max(-safeSide + R, Math.min(safeSide - R, r.x));
          const y = Math.max(safeBottom + R, Math.min(safeTop - R, r.y));
          let merged = -1;
          for (let c = 0; c < clusters; c++) {
            const dx = clX[c] - x;
            const dy = clY[c] - y;
            // merge anything closer than ~1.5u, and anything whose drawn rings would overlap
            const reach = Math.max(MERGE_DIST, (clRadius[c] + R) * 0.95);
            if (dx * dx + dy * dy < reach * reach) {
              merged = c;
              break;
            }
          }
          if (merged < 0) {
            merged = clusters++;
            clSumX[merged] = 0;
            clSumY[merged] = 0;
            clCount[merged] = 0;
            clProgress[merged] = 0;
            clOpacity[merged] = 0;
            clRadius[merged] = R;
            clColor[merged] = r.color;
          } else if (clColor[merged] !== r.color) clColor[merged] = WHITE_HEX;
          clSumX[merged] += x;
          clSumY[merged] += y;
          clCount[merged] += 1;
          clX[merged] = clSumX[merged] / clCount[merged];
          clY[merged] = clSumY[merged] / clCount[merged];
          clProgress[merged] = Math.max(clProgress[merged], r.progress);
          clOpacity[merged] = Math.max(clOpacity[merged], r.opacity);
          clRadius[merged] = Math.max(clRadius[merged], R);
        }

        // Merging moves centroids: fold clusters that now overlap each other (small k, few passes)
        for (let pass = 0; pass < 3; pass++) {
          let folded = false;
          for (let i = 0; i < clusters; i++) {
            for (let j = i + 1; j < clusters; j++) {
              const dx = clX[i] - clX[j];
              const dy = clY[i] - clY[j];
              const reach = Math.max(MERGE_DIST, (clRadius[i] + clRadius[j]) * 0.95);
              if (dx * dx + dy * dy >= reach * reach) continue;
              clSumX[i] += clSumX[j];
              clSumY[i] += clSumY[j];
              clCount[i] += clCount[j];
              clX[i] = clSumX[i] / clCount[i];
              clY[i] = clSumY[i] / clCount[i];
              clProgress[i] = Math.max(clProgress[i], clProgress[j]);
              clOpacity[i] = Math.max(clOpacity[i], clOpacity[j]);
              clRadius[i] = Math.max(clRadius[i], clRadius[j]);
              if (clColor[i] !== clColor[j]) clColor[i] = WHITE_HEX;
              const last = clusters - 1;
              clX[j] = clX[last];
              clY[j] = clY[last];
              clSumX[j] = clSumX[last];
              clSumY[j] = clSumY[last];
              clCount[j] = clCount[last];
              clProgress[j] = clProgress[last];
              clOpacity[j] = clOpacity[last];
              clRadius[j] = clRadius[last];
              clColor[j] = clColor[last];
              clusters--;
              j--;
              folded = true;
            }
          }
          if (!folded) break;
        }

        let chevrons = 0;
        for (let c = 0; c < clusters; c++) {
          const R = clRadius[c];
          const n = clCount[c];
          // merged markers grow a touch so their pips have room
          const drawR = n > 1 ? R * 1.12 : R;
          const cx = Math.max(-safeSide + drawR, Math.min(safeSide - drawR, clX[c]));
          const cy = Math.max(safeBottom + drawR, Math.min(safeTop - drawR, clY[c]));
          let overBoss = 0;
          if (bossOn) {
            const bx = cx - WorldFX.bossX;
            const by = cy - WorldFX.bossY;
            const reach = WorldFX.bossRadius * 1.75 + drawR;
            if (bx * bx + by * by < reach * reach) overBoss = 1;
          }
          writeCircleMatrix(im, count, cx, cy, drawR, TELEGRAPH_Z + 0.01);
          writeHexRGB(clColor[c], colors, count * 3);
          let m = count * 4;
          metas[m] = Math.min(1, clOpacity[c] * 1.2);
          metas[m + 1] = clProgress[c];
          metas[m + 2] = RING_STYLE_PORTAL;
          metas[m + 3] = drawR * 2;
          clears[count] = Math.min(MAX_PIPS, n) + overBoss * 100;
          count++;

          // Border chevron: a marker in the outer 15% of the screen is flagged at the edge
          if (chevrons >= MAX_EDGE_CHEVRONS || count >= MAX_RINGS + MAX_EDGE_CHEVRONS) continue;
          const gapX = (halfW - Math.abs(cx)) / (halfW * 2);
          const gapY = (halfH - Math.abs(cy)) / (halfH * 2);
          if (gapX > EDGE_ZONE && gapY > EDGE_ZONE) continue;
          let chx: number;
          let chy: number;
          let dirX = 0;
          let dirY = 0;
          const half = CHEVRON_SIZE * 0.5;
          if (gapX <= gapY) {
            dirX = cx > 0 ? -1 : 1;
            chx = -dirX * (safeSide - half);
            chy = Math.max(safeBottom + half, Math.min(safeTop - half, cy));
          } else {
            dirY = cy > 0 ? -1 : 1;
            chy = cy > 0 ? safeTop - half : safeBottom + half;
            chx = Math.max(-safeSide + half, Math.min(safeSide - half, cx));
          }
          // A marker hugging the border would hide its own chevron: step the chevron inward past it
          const ox = chx - cx;
          const oy = chy - cy;
          const clearR = drawR + CHEVRON_SIZE * 0.55;
          if (ox * ox + oy * oy < clearR * clearR) {
            chx = cx + dirX * clearR;
            chy = cy + dirY * clearR;
          }
          writeOrientedMatrix(im, count, chx, chy, dirX, dirY, CHEVRON_SIZE, TELEGRAPH_Z + 0.03);
          writeHexRGB(WHITE_HEX, colors, count * 3);
          m = count * 4;
          metas[m] = Math.min(1, clOpacity[c] + 0.15);
          metas[m + 1] = clProgress[c];
          metas[m + 2] = RING_STYLE_EDGE_CHEVRON;
          metas[m + 3] = CHEVRON_SIZE;
          clears[count] = 1;
          count++;
          chevrons++;
        }
      }
      flushInstancedBuffers(ringMesh, count, true);
    }

    // 4. Boss dash-slam lanes (white rails + red sweep) / player dash slipstream (cyan)
    const laneMesh = laneRef.current;
    if (laneMesh) {
      const lanes = TelegraphBuffer.lanes;
      const count = Math.min(lanes.length, MAX_LANES);
      if (count > 0) {
        const im = laneMesh.instanceMatrix.array as Float32Array;
        const colors = (laneMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute).array as Float32Array;
        const metas = (laneMesh.geometry.getAttribute('aMeta') as THREE.InstancedBufferAttribute).array as Float32Array;

        for (let i = 0; i < count; i++) {
          const l = lanes[i];
          const len = writeSegmentMatrix(im, i, l.x1, l.y1, l.x2, l.y2, l.width, TELEGRAPH_Z + 0.01);
          const player = isCyanHex(l.color);
          writeHexRGB(player ? l.color : WHITE_HEX, colors, i * 3);
          const m = i * 4;
          if (player) {
            metas[m] = l.opacity;
            metas[m + 1] = -1;
          } else {
            // wind-up opacity ramps 0.55 -> 1 (sweep progress); a live slam lane is >= ~0.94
            const prog = Math.max(0, Math.min(1, (l.opacity - 0.55) / 0.39));
            metas[m] = 1;
            metas[m + 1] = prog;
          }
          metas[m + 2] = len;
          metas[m + 3] = l.width;
        }
      }
      flushInstancedBuffers(laneMesh, count);
    }
  });

  return (
    <group name="telegraph_actor">
      <instancedMesh ref={ringRef} args={[pool.ringGeo, pool.ringMat, MAX_RINGS + MAX_EDGE_CHEVRONS]} frustumCulled={false} renderOrder={10} />
      <instancedMesh ref={laneRef} args={[pool.laneGeo, pool.laneMat, MAX_LANES]} frustumCulled={false} renderOrder={11} />
      <instancedMesh ref={tetherRef} args={[pool.tetherGeo, pool.tetherMat, MAX_TETHERS]} frustumCulled={false} renderOrder={12} />
      <instancedMesh ref={beamRef} args={[pool.beamGeo, pool.beamMat, MAX_BEAMS]} frustumCulled={false} renderOrder={13} />
      <instancedMesh ref={emitterRef} args={[pool.emitterGeo, pool.emitterMat, MAX_BEAMS]} frustumCulled={false} renderOrder={14} />
    </group>
  );
};
