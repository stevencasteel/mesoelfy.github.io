import { useFrame, useThree } from '@react-three/fiber';
import { useRef, useMemo, useEffect } from 'react';
import * as THREE from 'three';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { useStore } from '@/engine/state/global/useStore';
import { GameStream } from '@/engine/state/GameStream';
import { WorldFX, MAX_FLOOR_IMPULSES, IMPULSE_SLAM, IMPULSE_RESTORE } from '@/engine/graphics/WorldFX';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { ViewportHelper } from '@/engine/math/ViewportHelper';
import { CAMERA_CONFIG } from '@/engine/config/CameraConfig';
import { osMood } from '@/engine/graphics/OsMood';
import { backdrop } from './backdrop';

/**
 * LIVING FLOOR (Geometry Wars spring-grid feel, single draw call).
 *
 * One dense plane whose vertex shader bends the grid itself:
 *  - ripple rings travel outward from explosions / shockwaves (WorldFX impulse ring buffer)
 *  - boss materialize / phase breaks slam a crater + heavy ring into the floor
 *  - a gravity well sags the whole grid towards the boss (deeper every phase)
 *  - firing beams cut a kinked trench along their floor projection
 *  - overdrive drives rolling waves through the grid
 * Grid lines are evaluated in UN-displaced floor space, so they visibly bend with the surface.
 * Game-world positions are projected onto the floor through the floor camera, so a ring is
 * centred under the event on screen (events above the horizon land on the far floor).
 */
const MAX_BEAM_KINKS = 4;
const FLOOR_Y = -2;
const FLOOR_W = 112;
const FLOOR_D = 72;
const FLOOR_CENTER_Z = -26;
const FLOOR_SEG_X = 128;
const FLOOR_SEG_Z = 84;
const GRID_SECTION = 5;
const NDC_Y_SOFT_MAX = 0.13; // events above this screen height compress onto the far floor

const FLOOR_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uOverdrive;
  uniform vec4 uImpA[${MAX_FLOOR_IMPULSES}];   // x,z = floor centre, z = ring radius now, w = amplitude (floor units)
  uniform vec4 uImpB[${MAX_FLOOR_IMPULSES}];   // x = ring width, y = kind, z = progress 0..1, w = active
  uniform vec4 uWell;                          // x,z = floor centre, z = sag depth, w = radius
  uniform vec4 uBeamSeg[${MAX_BEAM_KINKS}];    // x1,z1,x2,z2
  uniform vec4 uBeamParam[${MAX_BEAM_KINKS}];  // x = depth, y = width, z = active

  varying vec3 vWorld;
  varying float vLift;
  varying float vWell;
  varying float vTrench;

  float segDist(vec2 p, vec2 a, vec2 b, out float h) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    return length(pa - ba * h);
  }

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec2 p = wp.xz;
    float dy = 0.0;
    vec2 dxz = vec2(0.0);

    // --- Impulses: ripple rings / slams / restore pulses ---
    for (int i = 0; i < ${MAX_FLOOR_IMPULSES}; i++) {
      if (uImpB[i].w > 0.5) {
        vec2 diff = p - uImpA[i].xy;
        float d = length(diff);
        vec2 dir = d > 1e-3 ? diff / d : vec2(0.0);
        float R = uImpA[i].z;
        float amp = uImpA[i].w;
        float w = max(0.4, uImpB[i].x);
        float kind = uImpB[i].y;
        float prog = uImpB[i].z;
        float delta = d - R;
        float crest = exp(-(delta * delta) / (w * w));
        float trough = exp(-((delta + w * 1.3) * (delta + w * 1.3)) / (w * w));
        dy += amp * (crest - 0.55 * trough);
        dxz += dir * amp * 0.95 * (crest - 0.4 * trough);
        if (kind > 0.5 && kind < 1.5) {
          // SLAM: crater that slowly refills
          float crater = exp(-(d * d) / (w * w * 3.0));
          dy -= amp * 1.6 * crater * pow(1.0 - prog, 1.3);
        }
      }
    }

    // --- Boss gravity well: long-tailed funnel, grid pulled inward ---
    if (uWell.z > 0.001) {
      vec2 diff = p - uWell.xy;
      float d = length(diff);
      float rr = d / max(1.0, uWell.w);
      float funnel = 1.0 / (1.0 + rr * rr);
      dy -= uWell.z * funnel;
      dxz -= (d > 1e-3 ? diff / d : vec2(0.0)) * uWell.z * 0.55 * rr * funnel * funnel;
      vWell = funnel;
    } else {
      vWell = 0.0;
    }

    // --- Firing beams: kinked trench along each beam's floor projection ---
    float trench = 0.0;
    for (int k = 0; k < ${MAX_BEAM_KINKS}; k++) {
      if (uBeamParam[k].z > 0.5) {
        float h;
        float sd = segDist(p, uBeamSeg[k].xy, uBeamSeg[k].zw, h);
        float bw = max(0.3, uBeamParam[k].y);
        float t = exp(-(sd * sd) / (bw * bw));
        float kink = 0.75 + 0.25 * sin(h * 46.0 - uTime * 24.0);
        dy -= uBeamParam[k].x * t * kink;
        trench = max(trench, t);
      }
    }
    vTrench = trench;

    // --- Overdrive: rolling waves through the whole grid ---
    if (uOverdrive > 0.01) {
      dy += sin(p.y * 0.55 - uTime * 6.5) * 0.22 * uOverdrive;
      dy += sin(length(p - vec2(0.0, -10.0)) * 0.7 - uTime * 8.0) * 0.12 * uOverdrive;
    }

    wp.y += dy;
    wp.xz += dxz;
    vLift = dy;
    vWorld = vec3(p.x, wp.y, p.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FLOOR_FRAGMENT_SHADER = /* glsl */ `
  uniform float uScrollZ;
  uniform float uTime;
  uniform float uOverdrive;
  uniform vec3 uSectionColor;
  uniform vec3 uCellColor;
  uniform float uSectionThickness;
  uniform float uCellThickness;
  uniform float uFadeDistance;
  uniform vec3 uCameraPos;
  uniform vec4 uImpA[${MAX_FLOOR_IMPULSES}];
  uniform vec4 uImpB[${MAX_FLOOR_IMPULSES}];
  uniform vec3 uImpColor[${MAX_FLOOR_IMPULSES}];
  uniform vec4 uWell;
  uniform vec3 uWellColor;
  uniform vec3 uBeamColor;
  uniform float uBaseDim;
  uniform float uEnergyDim;
  uniform float uReveal;
  uniform float uPrism;

  varying vec3 vWorld;
  varying float vLift;
  varying float vWell;
  varying float vTrench;

  vec3 hue(float h) {
    return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  }

  // Same line profile as drei's <Grid> (the established look), evaluated in bent space
  float gridLine(vec2 coord, float size, float thickness) {
    vec2 c = coord / size;
    vec2 g = abs(fract(c - 0.5) - 0.5) / max(fwidth(c), vec2(1e-4));
    float line = min(g.x, g.y) + 1.0 - thickness;
    return 1.0 - min(line, 1.0);
  }

  void main() {
    // Lines live in UN-displaced floor space (scrolling towards the camera) => they bend with the surface
    vec2 coord = vec2(vWorld.x, vWorld.z - uScrollZ);
    float cell = gridLine(coord, 1.0, uCellThickness);
    float section = gridLine(coord, ${GRID_SECTION.toFixed(1)}, uSectionThickness);

    float camDist = length(vWorld.xz - uCameraPos.xz);
    float fade = pow(clamp(1.0 - camDist / uFadeDistance, 0.0, 1.0), 1.6);

    // Deformed surface catches light: lifted crests brighten, sagging troughs dim a little
    float liftLight = clamp(1.0 + vLift * 0.45, 0.55, 2.2);

    vec3 col = mix(uCellColor, uSectionColor, min(1.0, uSectionThickness * section));
    float alpha = cell + section;
    alpha = mix(0.75 * alpha, alpha, section);
    col *= liftLight;

    vec3 glow = vec3(0.0);
    float glowA = 0.0;
    float lines = clamp(cell * 0.7 + section, 0.0, 1.0);

    for (int i = 0; i < ${MAX_FLOOR_IMPULSES}; i++) {
      if (uImpB[i].w > 0.5) {
        float d = length(vWorld.xz - uImpA[i].xy);
        float delta = d - uImpA[i].z;
        float w = max(0.4, uImpB[i].x);
        float kind = uImpB[i].y;
        float prog = uImpB[i].z;
        float energy = (1.0 - prog) * (kind > 1.5 ? 0.8 : 1.0);
        float crest = exp(-(delta * delta) / (w * w * 0.6));
        float lead = exp(-(delta * delta) / (w * w * 0.08));
        float sheet = crest * (0.05 + lines * 1.7);
        // The wave wears the colour of what caused it; only the lines light up, never the gaps
        glow += uImpColor[i] * (sheet * 1.5 + lead * lines * 1.1) * energy;
        glowA += (sheet * 0.8 + lead * lines * 0.6) * energy;
        if (kind > 0.5 && kind < 1.5) {
          float crater = exp(-(d * d) / (w * w * 2.0)) * pow(1.0 - prog, 1.5);
          glow += uImpColor[i] * crater * (0.25 + lines * 1.4);
          glowA += crater * (0.2 + lines * 0.8);
        }
      }
    }

    // Gravity well: crimson-hot lines converging into the funnel + molten rim
    if (uWell.z > 0.001) {
      float wellGlow = vWell * vWell;
      glow += uWellColor * lines * wellGlow * 1.5;
      glowA += lines * wellGlow * 0.9;
      float d = length(vWorld.xz - uWell.xy);
      float rim = exp(-pow((d - uWell.w * 0.85) / (uWell.w * 0.18), 2.0));
      float swirl = 0.6 + 0.4 * sin(atan(vWorld.z - uWell.y, vWorld.x - uWell.x) * 6.0 + uTime * 3.0);
      glow += uWellColor * rim * swirl * (0.12 + lines * 0.9);
      glowA += rim * swirl * (0.1 + lines * 0.5);
    }

    // Beam trenches: lethal red-orange scorch along the cut
    if (vTrench > 0.01) {
      float scorch = vTrench * (0.25 + lines * 1.3);
      glow += uBeamColor * scorch * 1.4 + vec3(1.0, 0.62, 0.55) * pow(vTrench, 6.0) * lines;
      glowA += scorch * 0.9;
    }

    // Overdrive: the player's cyan runs through the lines
    if (uOverdrive > 0.01) {
      float waveZ = sin(coord.y * 0.65 - uTime * 7.5) * 0.5 + 0.5;
      float od = uOverdrive * (0.15 + 0.55 * waveZ) * lines;
      glow += vec3(0.0, 0.82, 1.0) * od * 1.3;
      glowA += od * 0.75;
    }

    // ...and the instant it fires, one full spectrum sweeps out to the horizon
    if (uPrism > 0.01) {
      float front = (1.0 - uPrism) * 46.0;
      float band = exp(-pow((camDist - front) / 7.0, 2.0));
      glow += hue(fract(camDist * 0.07 - uTime * 0.35)) * band * (0.1 + lines * 2.0) * uPrism * 1.6;
      glowA += band * (0.1 + lines) * uPrism;
    }

    // Crowd dimming: the energy terms fade a little less than the base grid (feedback stays readable)
    glow *= uEnergyDim;
    glowA *= uEnergyDim;

    // Straight-alpha output: blend the base line colour with the additive energy terms
    float baseA = clamp(alpha, 0.0, 1.0) * uBaseDim;
    float outA = clamp(baseA + glowA, 0.0, 1.0);
    vec3 outCol = (col * baseA + glow) / max(outA, 1e-3);
    // Booting: the floor rolls out from the viewer to the horizon
    float edge = uReveal * 60.0;
    float roll = 1.0 - smoothstep(edge - 5.0, edge, camDist);
    outCol += uSectionColor * exp(-pow((camDist - edge + 3.0) / 2.0, 2.0)) * step(uReveal, 0.99) * lines;
    outA *= fade * roll;
    if (outA < 0.004) discard;
    gl_FragColor = vec4(min(outCol, vec3(1.0)), outA);
  }
`;

// Scratch (zero allocation per frame)
const _ndc = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _out = { x: 0, z: 0, dist: 1, ok: false };
// Grid colours are mixed in linear space (THREE.Color) and uploaded as display values: this raw
// ShaderMaterial writes straight to the canvas (same brightness as drei's colour-managed <Grid>).
const _sectionLin = new THREE.Color();
const _cellLin = new THREE.Color();
const _scale = { x: 0, z: 0, dist: 1, ok: false };

export const WireframeFloor = () => {
  const camera = useThree((s) => s.camera);
  const meshRef = useRef<THREE.Mesh>(null);

  // The floor is the OS: it wears the system's mood (see OsMood). The Overlord paints it crimson.
  const colors = useMemo(() => ({
    safe: { section: new THREE.Color('#00B83C'), cell: new THREE.Color('#0E7A2C') },
    warn: { section: new THREE.Color('#C79A00'), cell: new THREE.Color('#7A5C00') },
    critical: { section: new THREE.Color('#E0002F'), cell: new THREE.Color('#8A001C') },
    boss: { section: new THREE.Color('#C8102E'), cell: new THREE.Color('#7E0A1C') },
    sandbox: { section: new THREE.Color('#0066AA'), cell: new THREE.Color('#00E0FF') },
    overdriveSection: new THREE.Color('#00F0FF'),
    overdriveCell: new THREE.Color('#00B8FF'),
    meltdownSection: new THREE.Color('#FF5A00'),
    meltdownCell: new THREE.Color('#FF1744'),
  }), []);

  const currentSectionColor = useRef(new THREE.Color(colors.safe.section));
  const currentCellColor = useRef(new THREE.Color(colors.safe.cell));
  const crowdRef = useRef(0);
  const overdriveLevelRef = useRef(0);
  const meltdownLevelRef = useRef(0);
  const wellLevelRef = useRef(0);
  const pulseRef = useRef(0);
  const lastImpulseStartRef = useRef(-1);
  const revealRef = useRef(0);
  const scrollRef = useRef(0);
  const prismRef = useRef(0);
  const wasOverdriveRef = useRef(false);

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.PlaneGeometry(FLOOR_W, FLOOR_D, FLOOR_SEG_X, FLOOR_SEG_Z);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, FLOOR_Y, FLOOR_CENTER_Z);

    const mat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERTEX_SHADER,
      fragmentShader: FLOOR_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uScrollZ: { value: 0 },
        uOverdrive: { value: 0 },
        uSectionColor: { value: new THREE.Color('#00AA38') },
        uCellColor: { value: new THREE.Color('#0C6E28') },
        uSectionThickness: { value: 1.45 },
        uCellThickness: { value: 1.2 },
        uFadeDistance: { value: 46 },
        uCameraPos: { value: new THREE.Vector3(0, 2, 10) },
        uImpA: { value: Array.from({ length: MAX_FLOOR_IMPULSES }, () => new THREE.Vector4()) },
        uImpB: { value: Array.from({ length: MAX_FLOOR_IMPULSES }, () => new THREE.Vector4()) },
        uImpColor: { value: Array.from({ length: MAX_FLOOR_IMPULSES }, () => new THREE.Color()) },
        uWell: { value: new THREE.Vector4() },
        uWellColor: { value: new THREE.Color(1.0, 0.22, 0.08) },
        uBeamSeg: { value: Array.from({ length: MAX_BEAM_KINKS }, () => new THREE.Vector4()) },
        uBeamParam: { value: Array.from({ length: MAX_BEAM_KINKS }, () => new THREE.Vector4()) },
        // lethal red (not orange: summed over the green stage grid an orange scorch read as yellow)
        uBeamColor: { value: new THREE.Color(1.0, 0.16, 0.1) },
        uBaseDim: { value: 1 },
        uEnergyDim: { value: 1 },
        uReveal: { value: 0 },
        uPrism: { value: 0 },
      },
    });
    return { geometry: geo, material: mat };
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  /**
   * Projects a game-world point (orthographic game canvas, world units) to the floor plane through
   * this canvas' perspective camera. Writes into `out` (floor x/z + camera distance).
   */
  const projectToFloor = (gx: number, gy: number, out: typeof _out) => {
    let halfW = ViewportHelper.viewport.width * 0.5;
    let halfH = ViewportHelper.viewport.height * 0.5;
    if (halfW <= 1 || halfH <= 1) {
      halfW = (typeof window !== 'undefined' ? window.innerWidth : 1600) / CAMERA_CONFIG.BASE_ZOOM / 2;
      halfH = (typeof window !== 'undefined' ? window.innerHeight : 900) / CAMERA_CONFIG.BASE_ZOOM / 2;
    }
    const nx = gx / halfW;
    let ny = gy / halfH;
    if (ny > 0) ny = NDC_Y_SOFT_MAX * (1 - Math.exp(-ny / NDC_Y_SOFT_MAX));
    _ndc.set(nx, ny, 0.5).unproject(camera);
    _dir.copy(_ndc).sub(camera.position);
    if (_dir.y > -1e-4) {
      out.ok = false;
      return out;
    }
    const t = (FLOOR_Y - camera.position.y) / _dir.y;
    out.x = camera.position.x + _dir.x * t;
    out.z = camera.position.z + _dir.z * t;
    out.dist = Math.hypot(out.x - camera.position.x, FLOOR_Y - camera.position.y, out.z - camera.position.z);
    out.ok = true;
    return out;
  };

  /** Floor units per game unit (horizontal) at a game position. */
  const floorScaleAt = (gx: number, gy: number) => {
    const a = projectToFloor(gx, gy, _out);
    if (!a.ok) return 1;
    const ax = a.x;
    const b = projectToFloor(gx + 1, gy, _scale);
    if (!b.ok) return 1;
    // re-project the centre (projectToFloor reuses _out)
    projectToFloor(gx, gy, _out);
    return Math.abs(b.x - ax);
  };

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const elapsed = state.clock.elapsedTime;
    const u = material.uniforms;
    const isOverdrive = GameStream.get('OVERDRIVE_ACTIVE') > 0;
    overdriveLevelRef.current = THREE.MathUtils.lerp(overdriveLevelRef.current, isOverdrive ? 1.0 : 0.0, Math.min(1, dt * 8.0));
    const odLevel = overdriveLevelRef.current;

    // Integrated, not elapsed * speed: a change of pace must never make the grid jump
    const wave = GameStream.get('RUN_ACTIVE') === 1 ? GameStream.get('SCENARIO_INDEX') : 0;
    const speed = (isOverdrive ? 3.2 : 0.6 + wave * 0.22) + (backdrop.surge > 0 ? 6 : 0);
    scrollRef.current = (scrollRef.current + dt * speed) % GRID_SECTION;
    u.uScrollZ.value = -scrollRef.current;
    u.uTime.value = elapsed;
    u.uOverdrive.value = odLevel;
    (u.uCameraPos.value as THREE.Vector3).copy(camera.position);

    // --- STATE-BASED GRID COLOURING ---
    const { systemIntegrity, isZenMode } = useGameStore.getState();
    const bootState = useStore.getState().bootState;
    if (isZenMode) {
      const time = elapsed * 0.1;
      currentSectionColor.current.setHSL(time % 1, 0.85, 0.28);
      currentCellColor.current.setHSL((time + 0.1) % 1, 0.9, 0.5);
    } else {
      const bossStage = bootState !== 'sandbox' && (GameStream.get('BOSS_MAX_HP') > 0 || WorldFX.bossActive === 1);
      const target =
        bootState === 'sandbox' ? colors.sandbox : bossStage ? colors.boss : colors[bootState === 'active' ? osMood(systemIntegrity) : 'safe'];
      currentSectionColor.current.lerp(target.section, Math.min(1, dt * 3.0));
      currentCellColor.current.lerp(target.cell, Math.min(1, dt * 3.0));
    }

    const section = _sectionLin;
    const cell = _cellLin;
    section.copy(currentSectionColor.current);
    cell.copy(currentCellColor.current);

    if (odLevel > 0.01) {
      const odPulse = 0.5 + 0.5 * Math.sin(elapsed * 8.5);
      section.lerp(colors.overdriveSection, odLevel * (0.45 + 0.25 * odPulse));
      cell.lerp(colors.overdriveCell, odLevel * (0.3 + 0.25 * (1 - odPulse)));
    }

    // Boss SYSTEM_MELTDOWN (phase 3): floor runs molten
    const bossPhase = GameStream.get('BOSS_PHASE');
    const bossAlive = GameStream.get('BOSS_HP') > 0;
    const meltdown = !isZenMode && bossPhase >= 3 && bossAlive;
    meltdownLevelRef.current = THREE.MathUtils.lerp(meltdownLevelRef.current, meltdown ? 1 : 0, Math.min(1, dt * 3.0));
    if (meltdownLevelRef.current > 0.01) {
      const m = meltdownLevelRef.current;
      const heat = 0.5 + 0.5 * Math.sin(elapsed * 6.0);
      section.lerp(colors.meltdownSection, m * (0.55 + 0.25 * heat));
      cell.lerp(colors.meltdownCell, m * 0.5);
    }

    // Low SYSTEM_INTEGRITY: alarm pulse that quickens as the OS approaches failure
    if (!isZenMode && bootState === 'active' && systemIntegrity > 0 && systemIntegrity < 45) {
      const danger = 1 - systemIntegrity / 45;
      const alarm = 0.5 + 0.5 * Math.sin(elapsed * Math.PI * (1.6 + danger * 3.2));
      section.multiplyScalar(1 + alarm * danger * 0.9);
      cell.multiplyScalar(1 + alarm * danger * 0.6);
    }

    // --- CROWD DIMMING: the grid steps back as the arena fills so entities stay on top ---
    const crowdTarget = Math.min(1, Math.max(0, (WorldFX.hostileCount - 10) / 45));
    crowdRef.current += (crowdTarget - crowdRef.current) * Math.min(1, dt * 2.5);
    const crowd = isZenMode ? 0 : crowdRef.current;
    u.uBaseDim.value = 0.72 - crowd * 0.3;
    u.uEnergyDim.value = 0.62 - crowd * 0.2;

    revealRef.current = backdrop.cover > 0.5 ? 0 : Math.min(1, revealRef.current + dt / 1.1);
    u.uReveal.value = revealRef.current;

    if (isOverdrive && !wasOverdriveRef.current) prismRef.current = 1;
    wasOverdriveRef.current = isOverdrive;
    prismRef.current = Math.max(0, prismRef.current - dt / 1.3);
    u.uPrism.value = prismRef.current;

    // --- IMPULSES (engine render-time ages: frozen together with the particles they accompany) ---
    const impA = u.uImpA.value as THREE.Vector4[];
    const impB = u.uImpB.value as THREE.Vector4[];
    const impC = u.uImpColor.value as THREE.Color[];
    const now = WorldFX.simTime;
    let newest = -1;
    let newestEnergy = 0;
    for (let i = 0; i < MAX_FLOOR_IMPULSES; i++) {
      const age = now - WorldFX.impStart[i];
      const dur = WorldFX.impDuration[i];
      if (age < 0 || age >= dur) {
        impB[i].w = 0;
        continue;
      }
      const prog = age / dur;
      const gx = WorldFX.impX[i];
      const gy = WorldFX.impY[i];
      const s = floorScaleAt(gx, gy);
      const pt = _out;
      if (!pt.ok) {
        impB[i].w = 0;
        continue;
      }
      const kind = WorldFX.impKind[i];
      const strength = WorldFX.impStrength[i];
      const eased = 1 - Math.pow(1 - prog, 2.2);
      const radius = Math.max(0.6, eased * WorldFX.impRadius[i] * s);
      const fadeIn = Math.min(1, prog * 8.0);
      const tail = Math.pow(1 - prog, kind === IMPULSE_RESTORE ? 0.9 : 1.4);
      // Amplitude scales with distance so a ring reads with similar screen size near and far
      const amp = strength * fadeIn * tail * (kind === IMPULSE_SLAM ? 0.036 : kind === IMPULSE_RESTORE ? 0.014 : 0.021) * pt.dist * (1 + odLevel * 0.5);
      const width = (0.9 + eased * 2.4) * Math.max(0.35, s) * (kind === IMPULSE_RESTORE ? 2.0 : 1.0);
      impA[i].set(pt.x, pt.z, radius, amp);
      impB[i].set(width, kind, prog, 1);
      impC[i].setRGB(WorldFX.impR[i], WorldFX.impG[i], WorldFX.impB[i]);
      if (WorldFX.impStart[i] > newest) {
        newest = WorldFX.impStart[i];
        newestEnergy = strength;
      }
    }

    // Global floor flash for each new impulse (decays on the render clock)
    if (newest > lastImpulseStartRef.current) {
      lastImpulseStartRef.current = newest;
      pulseRef.current = Math.min(1.2, pulseRef.current * 0.6 + newestEnergy * 0.35);
    }
    pulseRef.current *= Math.exp(-dt * 3.0);
    const pulse = pulseRef.current;
    if (pulse > 0.01) {
      section.multiplyScalar(1 + pulse * 0.6);
      cell.multiplyScalar(1 + pulse * 0.5);
    }
    // x1.35 ~ matches the ACES-tone-mapped brightness of the previous drei <Grid>
    (u.uSectionColor.value as THREE.Color).copyLinearToSRGB(section).multiplyScalar(1.35);
    (u.uCellColor.value as THREE.Color).copyLinearToSRGB(cell).multiplyScalar(1.35);
    u.uSectionThickness.value = 1.45 + pulse * 0.8 + odLevel * 0.35 + meltdownLevelRef.current * 0.3;
    u.uCellThickness.value = 1.2 + pulse * 0.4 + odLevel * 0.25;
    u.uFadeDistance.value = 46 + pulse * 8 + odLevel * 6;

    // --- BOSS GRAVITY WELL (deepens every phase) ---
    const well = u.uWell.value as THREE.Vector4;
    const wantWell = WorldFX.bossActive === 1 && bossAlive && !isZenMode;
    wellLevelRef.current = THREE.MathUtils.lerp(wellLevelRef.current, wantWell ? 1 : 0, Math.min(1, dt * 2.5));
    if (wellLevelRef.current > 0.01 && WorldFX.bossActive === 1) {
      const s = floorScaleAt(WorldFX.bossX, WorldFX.bossY);
      const pt = _out;
      if (pt.ok) {
        const phaseMul = bossPhase >= 3 ? 2.3 : bossPhase >= 2 ? 1.3 : 0.95;
        const throb = 1 + 0.08 * Math.sin(elapsed * (bossPhase >= 3 ? 9 : 4));
        const depth = 0.05 * pt.dist * phaseMul * throb * wellLevelRef.current;
        const radius = Math.max(3, WorldFX.bossRadius * (bossPhase >= 3 ? 2.8 : 2.3) * s);
        well.set(pt.x, pt.z, depth, radius);
      } else {
        well.z = 0;
      }
    } else {
      well.z = 0;
    }
    (u.uWellColor.value as THREE.Color).setRGB(1.0, bossPhase >= 3 ? 0.34 : 0.16, 0.06);

    // --- FIRING BEAMS: kinked trenches ---
    const seg = u.uBeamSeg.value as THREE.Vector4[];
    const bp = u.uBeamParam.value as THREE.Vector4[];
    let k = 0;
    const beams = TelegraphBuffer.beams;
    for (let i = 0; i < beams.length && k < MAX_BEAM_KINKS; i++) {
      const b = beams[i];
      if (b.phase !== 'firing') continue;
      const a = projectToFloor(b.x1, b.y1, _out);
      if (!a.ok) continue;
      const ax = a.x;
      const az = a.z;
      const ad = a.dist;
      // clip the far end to a sane length on the floor
      const ex = b.x1 + (b.x2 - b.x1) * 0.6;
      const ey = b.y1 + (b.y2 - b.y1) * 0.6;
      const e = projectToFloor(ex, ey, _scale);
      if (!e.ok) continue;
      seg[k].set(ax, az, e.x, e.z);
      bp[k].set(0.017 * ad * (1 + odLevel * 0.3) * Math.min(1, b.opacity), 0.55 + 0.012 * ad, 1, 0);
      k++;
    }
    for (; k < MAX_BEAM_KINKS; k++) bp[k].z = 0;

    if (meshRef.current) meshRef.current.visible = true;
  });

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      material={material}
      renderOrder={-1}
      frustumCulled={false}
    />
  );
};
