import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '@/engine/state/global/useStore';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { GameStream } from '@/engine/state/GameStream';
import { WorldFX } from '@/engine/graphics/WorldFX';
import { MOOD_HEX, osMood } from '@/engine/graphics/OsMood';
import { backdrop } from './backdrop';

/** Runes and maths operators: the character set of the original boot screen. */
const GLYPH_COLS = 8;
const GLYPH_ROWS = 8;
const GLYPH_PX = 32;

const createGlyphAtlas = (): THREE.CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = GLYPH_COLS * GLYPH_PX;
  canvas.height = GLYPH_ROWS * GLYPH_PX;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${GLYPH_PX * 0.72}px "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < GLYPH_COLS * GLYPH_ROWS; i++) {
      const code = i % 2 === 0 ? 0x16a0 + ((i * 7) % 64) : 0x2200 + ((i * 5) % 64);
      const col = i % GLYPH_COLS;
      const row = Math.floor(i / GLYPH_COLS);
      ctx.fillText(String.fromCharCode(code), (col + 0.5) * GLYPH_PX, (row + 0.5) * GLYPH_PX);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
};

const VERT = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec2 uRes;
  uniform float uCell;
  uniform float uPhase;
  uniform float uTime;
  uniform vec3 uColor;
  uniform vec3 uPurple;
  uniform vec3 uRed;
  uniform float uMixRed;
  uniform float uMixPurple;
  uniform float uCover;
  uniform float uHorizon;
  uniform float uLevel;
  varying vec2 vNdc;

  float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

  void main() {
    vec2 cell = vec2(uCell, uCell * 1.15);
    vec2 px = gl_FragCoord.xy / cell;
    vec2 id = floor(px);
    vec2 f = fract(px);
    float rows = uRes.y / cell.y;

    // One drop per column, each with its own speed and rest
    float h = hash(id.x + 1.0);
    float cycle = rows * mix(1.5, 3.2, hash(id.x + 9.0));
    float head = mod(h * 997.0 + uPhase * mix(5.0, 13.0, hash(id.x + 5.0)), cycle);
    float behind = head - (rows - id.y);
    float trail = behind > 0.0 ? exp(-behind * 0.17) : 0.0;
    float lead = behind > 0.0 && behind < 1.0 ? 1.0 : 0.0;

    float swap = floor(uTime * mix(1.0, 5.0, hash2(id)) + h * 7.0);
    float glyph = floor(hash2(id + swap * 0.37) * 64.0);
    vec2 g = vec2(mod(glyph, 8.0), 7.0 - floor(glyph / 8.0));
    float ink = texture2D(uAtlas, (g + f) / 8.0).a;

    float pick = hash2(id + 3.1);
    vec3 col = pick < uMixRed ? uRed : pick < uMixRed + uMixPurple ? uPurple : uColor;
    col = mix(col, vec3(1.0), lead * 0.45);

    // In game the rain stays in the sky; on the title screen it owns the whole screen
    float sky = smoothstep(uHorizon, uHorizon + 0.55, vNdc.y);
    float where = mix(sky, 1.0, uCover);
    float a = ink * (trail * 0.75 + lead * 0.4) * where * uLevel;

    float glow = exp(-abs(vNdc.y - uHorizon) * 7.0) * 0.1 * (1.0 - uCover);
    gl_FragColor = vec4(col * a + uColor * glow, 1.0);
  }
`;

const BOSS_COLOR = new THREE.Color('#C8102E');
const PLANE = new THREE.PlaneGeometry(2, 2);
const _dir = new THREE.Vector3();
const _target = new THREE.Color();

/** One quad behind everything. Dim by design: it gives the black depth, it never competes with the fight. */
export const MatrixRain = () => {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const potato = useStore((s) => s.graphicsMode === 'POTATO');
  const cover = useRef(backdrop.cover);
  const crowd = useRef(0);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        uniforms: {
          uAtlas: { value: createGlyphAtlas() },
          uRes: { value: new THREE.Vector2(1, 1) },
          uCell: { value: 18 },
          uPhase: { value: 0 },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(MOOD_HEX.safe).convertLinearToSRGB() },
          uPurple: { value: new THREE.Color('#B45CFF').convertLinearToSRGB() },
          uRed: { value: new THREE.Color('#FF003C').convertLinearToSRGB() },
          uMixRed: { value: 0 },
          uMixPurple: { value: 0 },
          uCover: { value: 1 },
          uHorizon: { value: 0.2 },
          uLevel: { value: 0 },
        },
      }),
    []
  );
  useEffect(
    () => () => {
      (material.uniforms.uAtlas.value as THREE.Texture).dispose();
      material.dispose();
    },
    [material]
  );

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const u = material.uniforms;
    (u.uRes.value as THREE.Vector2).set(size.width * dpr, size.height * dpr);
    u.uCell.value = 18 * dpr;
    u.uTime.value = state.clock.elapsedTime;

    backdrop.surge = Math.max(0, backdrop.surge - dt);
    const overdrive = GameStream.get('OVERDRIVE_ACTIVE') > 0;
    const speed = backdrop.surge > 0 ? 7 : overdrive ? 2.6 : 1;
    u.uPhase.value += dt * speed;

    cover.current += (backdrop.cover - cover.current) * Math.min(1, dt * 3.2);
    u.uCover.value = cover.current;
    u.uMixRed.value += (backdrop.red - u.uMixRed.value) * Math.min(1, dt * 5);
    u.uMixPurple.value += (backdrop.purple - u.uMixPurple.value) * Math.min(1, dt * 5);

    const { systemIntegrity, isZenMode } = useGameStore.getState();
    const color = u.uColor.value as THREE.Color;
    if (isZenMode) color.setHSL((state.clock.elapsedTime * 0.05) % 1, 0.9, 0.6);
    else {
      const boss = GameStream.get('BOSS_MAX_HP') > 0;
      if (boss) _target.copy(BOSS_COLOR).convertLinearToSRGB();
      else _target.set(MOOD_HEX[osMood(systemIntegrity)]).convertLinearToSRGB();
      color.lerp(_target, Math.min(1, dt * 2));
    }

    // The busier the arena, the quieter the sky
    const busy = Math.min(1, Math.max(0, (WorldFX.hostileCount - 6) / 40));
    crowd.current += (busy - crowd.current) * Math.min(1, dt * 2);
    const playing = 0.5 - crowd.current * 0.22 + (overdrive ? 0.12 : 0);
    const level = playing + (0.8 - playing) * cover.current + (backdrop.surge > 0 ? 0.25 : 0);
    u.uLevel.value += (level - u.uLevel.value) * Math.min(1, dt * 4);

    camera.getWorldDirection(_dir);
    u.uHorizon.value = Math.tan(-Math.asin(_dir.y)) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  });

  if (potato) return null;
  return <mesh geometry={PLANE} material={material} frustumCulled={false} renderOrder={-10} />;
};
