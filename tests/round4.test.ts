/**
 * Round 4 contracts, verified at fixed 1/60 ticks exactly like the Gauntlet capture:
 *  1. beam telegraphs: (x1,y1) is the emitter (boss rim / splicer nose) and the beam extends away
 *     from it; 'locking'/'locked' opacity is the 0 -> 1 phase progress; simultaneous lethal beams are
 *     >= 60 deg apart (two clearly separate beams, never one fat path);
 *  2. spawn warning rings: inside the arena safe area (below the header, above the footer, inside the
 *     side edges), >= SPAWN_RING_SPACING apart, never on the Overlord's silhouette;
 *  3. the Overlord's full silhouette (incl. the phase-3 swell) stays below the header band;
 *  4. destructible (BOSS_ORB) vs indestructible (BOSS_ORB_SOLID) bullets;
 *  5. colour grammar of logic-emitted colours; 7. PANELS_RESET on arena restore / sector climax.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessEngine, HeadlessEngine } from './helpers/headlessEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { TelegraphBuffer, BeamTelegraph, RingTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { Faction, Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { ProjectileData } from '@/engine/ecs/components/ProjectileData';
import { LifetimeData } from '@/engine/ecs/components/LifetimeData';
import { Entity } from '@/engine/ecs/Entity';
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { GameEventBus } from '@/engine/signals/GameEventBus';
import { GameEvents, GameEventPayloads } from '@/engine/signals/GameEvents';
import { SECTOR_SCENARIOS, SPAWN_WARNING_COLOR, STAGE_ACCENTS } from '@/engine/config/Scenarios';
import {
  ArenaSafeRect,
  BOSS_BASE_SCALE,
  BOSS_HEADER_MARGIN,
  BOSS_P3_GROW,
  bossSilhouetteRadius,
  getArenaSafeRect,
} from '@/engine/config/ArenaSafeArea';
import { P2_TWIN_SPREAD, P3_PAIR_SPREAD } from '@/engine/handlers/ai/BossOverlordLogic';
import { SPLICER_NOSE } from '@/engine/handlers/ai/SplicerLogic';
import { HIJACK_AMBER } from '@/engine/handlers/ai/LeechLogic';
import { OVERCLOCK_COLOR, PANEL_BUFF_META } from '@/engine/systems/PanelBuffSystem';
import { SPAWN_RING_DRAW_SCALE, SPAWN_RING_SPACING } from '@/engine/systems/WaveSystem';
import { handleBulletClash } from '@/engine/handlers/combat/CombatHandlers';
import { CombatContext } from '@/engine/handlers/combat/types';
import { PanelId } from '@/engine/config/PanelConfig';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { HealthData } from '@/engine/ecs/components/HealthData';

const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const TICK = 1 / 60;
const DEG = Math.PI / 180;

const boot = () => {
  const h = createHeadlessEngine();
  h.qa.stepSim(2.5);
  return h;
};

const variantOf = (e: Entity) => e.getComponent<IdentityData>(ComponentType.Identity)?.variant;

const liveOf = (variant: string): Entity[] => {
  const out: Entity[] = [];
  for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) {
    if (e.active && variantOf(e) === variant) out.push(e);
  }
  return out;
};
const posOf = (e: Entity) => e.getComponent<TransformData>(ComponentType.Transform)!;

const dirAngle = (b: BeamTelegraph) => Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
const angleBetween = (a: number, b: number) => {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
};

/** Emitter of `b` lies `rim` from (cx, cy) and the beam points radially away from it. */
const radialFrom = (b: BeamTelegraph, cx: number, cy: number) => {
  const ex = b.x1 - cx;
  const ey = b.y1 - cy;
  const r = Math.hypot(ex, ey);
  const dx = b.x2 - b.x1;
  const dy = b.y2 - b.y1;
  const cos = r > 1e-6 ? (ex * dx + ey * dy) / (r * Math.hypot(dx, dy)) : 0;
  return { r, cos };
};

/** Boss beams = beams leaving the boss radially from its rim. */
const bossBeams = (): BeamTelegraph[] => {
  const boss = liveOf(EnemyTypes.BOSS_OVERLORD)[0];
  if (!boss) return [];
  const t = posOf(boss);
  return TelegraphBuffer.beams.filter((b) => {
    const { r, cos } = radialFrom(b, t.x, t.y);
    return r > 2.5 && r < 6.5 && cos > 0.995;
  });
};

const isTelegraph = (b: BeamTelegraph) => b.phase === 'locking' || b.phase === 'locked';

/** Arrival warning rings (portal rings of non-boss spawns). */
const arrivalRings = (): RingTelegraph[] =>
  TelegraphBuffer.rings.filter((r) => r.color === SPAWN_WARNING_COLOR && r.radius < 1.0);

const hueOf = (hex: string): { h: number; s: number } => {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const c = max - min;
  if (c < 1e-6) return { h: -1, s: 0 };
  let h: number;
  if (max === r) h = ((g - b) / c) % 6;
  else if (max === g) h = (b - r) / c + 2;
  else h = (r - g) / c + 4;
  h *= 60;
  return { h: h < 0 ? h + 360 : h, s: c / max };
};
/** Yellow / amber / gold family (hue ~38..70 deg, saturated). */
const isGoldish = (hex: string) => {
  const { h, s } = hueOf(hex);
  return s > 0.35 && h >= 38 && h <= 70;
};

describe('Round 4 (1): beam telegraph contract', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(4242));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  it('boss lanes leave the armour rim and point away; locking/locked opacity is the 0 -> 1 phase progress', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    // Park the ship in the top-left corner (off the lanes) so hit-stops do not freeze the sim
    h.moveMouse(0.04, 0.14);
    for (const phase of [2, 3] as const) {
      h.qa.restoreArena(true);
      h.qa.setBossPhase(phase);
      // per-lane (angle) progress bookkeeping
      let prev = new Map<string, { phase: string; op: number }>();
      let completedLocking = 0;
      let completedLocked = 0;
      let checked = 0;
      for (let i = 0; i < 60 * 8; i++) {
        h.qa.stepSim(TICK);
        const boss = liveOf(EnemyTypes.BOSS_OVERLORD)[0];
        expect(boss).toBeDefined();
        const st = boss.getComponent<AIStateData>(ComponentType.State)!;
        const rim = st.treeState.rimRadius;
        const t = posOf(boss);
        const beams = bossBeams();
        const next = new Map<string, { phase: string; op: number }>();
        for (const b of beams) {
          // Emitter on the rim (beams are pushed before physics moves the core this tick)
          expect(Math.abs(Math.hypot(b.x1 - t.x, b.y1 - t.y) - rim)).toBeLessThan(0.1);
          if (!isTelegraph(b)) continue;
          expect(b.opacity).toBeGreaterThanOrEqual(0);
          expect(b.opacity).toBeLessThanOrEqual(1);
          const key = (Math.round(dirAngle(b) / (0.5 * DEG)) * 0.5).toFixed(1);
          const last = prev.get(key);
          if (last && last.phase === b.phase) expect(b.opacity).toBeGreaterThanOrEqual(last.op - 1e-9);
          next.set(key, { phase: b.phase, op: b.opacity });
          checked++;
        }
        // A lane that left 'locking' / 'locked' had swept (nearly) to 1 first
        for (const [key, last] of prev) {
          const now = next.get(key);
          if (now && now.phase === last.phase) continue;
          if (last.phase === 'locking') {
            expect(last.op).toBeGreaterThan(0.9);
            completedLocking++;
          } else if (last.phase === 'locked') {
            expect(last.op).toBeGreaterThan(0.9);
            completedLocked++;
          }
        }
        prev = next;
      }
      expect(checked).toBeGreaterThan(100);
      expect(completedLocking).toBeGreaterThanOrEqual(4);
      expect(completedLocked).toBeGreaterThanOrEqual(4);
    }
  });

  it('two firing boss beams are always >= 60 deg apart; every meltdown lane in a still is a distinct beam', () => {
    expect(2 * P2_TWIN_SPREAD).toBeGreaterThanOrEqual(60 * DEG);
    expect(P3_PAIR_SPREAD).toBeGreaterThanOrEqual(60 * DEG);
    h.setFlags({ godMode: true, panelGodMode: true });
    h.moveMouse(0.04, 0.14);
    for (const phase of [2, 3] as const) {
      h.qa.restoreArena(true);
      h.qa.setBossPhase(phase);
      let pairsSeen = 0;
      for (let i = 0; i < 60 * 8; i++) {
        h.qa.stepSim(TICK);
        const beams = bossBeams();
        const firing = beams.filter((b) => b.phase === 'firing').map(dirAngle);
        for (let a = 0; a < firing.length; a++) {
          for (let b = a + 1; b < firing.length; b++) {
            expect(angleBetween(firing[a], firing[b])).toBeGreaterThanOrEqual(60 * DEG - 1e-6);
            pairsSeen++;
          }
        }
        if (phase === 3) {
          // firing pair + warned pair interleave on the comb: all lanes >= ~30 deg apart
          const all = beams.map(dirAngle);
          for (let a = 0; a < all.length; a++) {
            for (let b = a + 1; b < all.length; b++) {
              expect(angleBetween(all[a], all[b])).toBeGreaterThan(28 * DEG);
            }
          }
        }
      }
      expect(pairsSeen).toBeGreaterThan(20);
    }
  });

  it('the 06 still: a firing V (2 beams) beside a warned V (2 beams), emitters on the rim', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    qa.stepSim(2.2);
    qa.setBossPhase(2);
    qa.stepSim(1.5);
    qa.setBossPhase(3);
    qa.stepSim(2.6);
    const t = qa.getTelemetry();
    expect(t.bossPhase).toBe(3);
    expect(t.playerHealth).toBeGreaterThan(0);
    const beams = bossBeams();
    const firing = beams.filter((b) => b.phase === 'firing');
    const warned = beams.filter(isTelegraph);
    expect(firing).toHaveLength(2);
    expect(warned).toHaveLength(2);
    expect(angleBetween(dirAngle(firing[0]), dirAngle(firing[1]))).toBeGreaterThanOrEqual(60 * DEG - 1e-6);
  });

  it('splicer lanes start at the lance nose and point away from it; opacity carries the countdown', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('KERNEL_PANIC', true);
    qa.restoreArena(true);
    h.setFlags({ peaceMode: true });
    h.moveMouse(0.5, 0.5);
    // keep both alive through the ship's auto-fire for the whole check
    for (const id of [...qa.spawnWaveTest('splicer', 1, -12, 4), ...qa.spawnWaveTest('splicer', 1, 12, -4)]) {
      const hp = ServiceLocator.getRegistry().getEntity(id)!.getComponent<HealthData>(ComponentType.Health)!;
      hp.max = 1e6;
      hp.current = 1e6;
    }
    let checked = 0;
    let sawFullSweep = false;
    for (let i = 0; i < 60 * 6; i++) {
      qa.stepSim(TICK);
      const splicers = liveOf(EnemyTypes.SPLICER);
      for (const b of TelegraphBuffer.beams) {
        // which splicer emitted it: its nose sits SPLICER_NOSE from the body along the beam
        const owner = splicers.find((s) => {
          const p = posOf(s);
          const { r, cos } = radialFrom(b, p.x, p.y);
          return Math.abs(r - SPLICER_NOSE) < 0.25 && cos > 0.99;
        });
        expect(owner, `beam ${b.phase} at (${b.x1.toFixed(2)}, ${b.y1.toFixed(2)}) has no emitter nose`).toBeDefined();
        if (isTelegraph(b)) {
          expect(b.opacity).toBeGreaterThanOrEqual(0);
          expect(b.opacity).toBeLessThanOrEqual(1);
          if (b.opacity > 0.95) sawFullSweep = true;
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
    expect(sawFullSweep).toBe(true);
  });
});

describe('Round 4 (2, 3): arena safe area — spawn rings and boss framing', () => {
  let h: HeadlessEngine;
  const SAFE: ArenaSafeRect = { left: 0, right: 0, top: 0, bottom: 0 };

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(99));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  /** Checks every arrival ring of this tick; returns how many were checked. */
  const checkRings = (label: string): number => {
    const rings = arrivalRings();
    for (const r of rings) {
      const inset = r.radius * SPAWN_RING_DRAW_SCALE;
      getArenaSafeRect(inset, SAFE);
      const where = `${label}: ring at (${r.x.toFixed(2)}, ${r.y.toFixed(2)})`;
      expect(r.x, where).toBeGreaterThanOrEqual(SAFE.left - 1e-6);
      expect(r.x, where).toBeLessThanOrEqual(SAFE.right + 1e-6);
      expect(r.y, where).toBeGreaterThanOrEqual(SAFE.bottom - 1e-6);
      expect(r.y, where).toBeLessThanOrEqual(SAFE.top + 1e-6);
    }
    for (let a = 0; a < rings.length; a++) {
      for (let b = a + 1; b < rings.length; b++) {
        const d = Math.hypot(rings[a].x - rings[b].x, rings[a].y - rings[b].y);
        expect(d, `${label}: stacked rings`).toBeGreaterThanOrEqual(SPAWN_RING_SPACING - 1e-6);
      }
    }
    const boss = liveOf(EnemyTypes.BOSS_OVERLORD)[0];
    if (boss) {
      const t = posOf(boss);
      const phase = boss.getComponent<AIStateData>(ComponentType.State)!.treeState.appliedBossPhase ?? 1;
      const sil = bossSilhouetteRadius(BOSS_BASE_SCALE * (phase >= 3 ? BOSS_P3_GROW : 1));
      for (const r of rings) {
        const d = Math.hypot(r.x - t.x, r.y - t.y);
        expect(d, `${label}: ring on the boss body`).toBeGreaterThan(sil + r.radius);
      }
    }
    return rings.length;
  };

  it.each(['MEM_LEAK_SWARM', 'FIREWALL_LOCKDOWN', 'ROOTKIT_SIEGE', 'KERNEL_PANIC'] as const)(
    '%s: every warning ring is inside the safe area and none stack',
    (id) => {
      h.setFlags({ godMode: true, panelGodMode: true });
      h.qa.restoreArena(true);
      h.moveMouse(0.5, 0.55);
      h.qa.jumpScenario(id, true);
      let seen = 0;
      for (let i = 0; i < 60 * 14; i++) {
        h.qa.stepSim(TICK);
        seen += checkRings(id);
      }
      expect(seen).toBeGreaterThan(200);
    }
  );

  it('boss stage: escort / add rings stay off the Overlord silhouette and inside the safe area', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    const { qa } = h;
    qa.restoreArena(true);
    h.moveMouse(0.5, 0.85);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    let seen = 0;
    for (let i = 0; i < 60 * 5; i++) {
      qa.stepSim(TICK);
      seen += checkRings('phase 1');
    }
    qa.setBossPhase(2);
    for (let i = 0; i < 60 * 5; i++) {
      qa.stepSim(TICK);
      seen += checkRings('phase 2');
    }
    qa.setBossPhase(3);
    for (let i = 0; i < 60 * 5; i++) {
      qa.stepSim(TICK);
      seen += checkRings('phase 3');
    }
    expect(seen).toBeGreaterThan(60);
  });

  it('the Overlord silhouette (incl. the 1.25x phase-3 swell) clears the header band in every phase', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    getArenaSafeRect(0, SAFE);
    const limit = SAFE.top - BOSS_HEADER_MARGIN + 0.05;
    const check = (label: string, settleTicks: number, ticks: number, scale: number) => {
      for (let i = 0; i < ticks; i++) {
        qa.stepSim(TICK);
        if (i < settleTicks) continue;
        const boss = liveOf(EnemyTypes.BOSS_OVERLORD)[0];
        expect(boss, label).toBeDefined();
        const st = boss.getComponent<AIStateData>(ComponentType.State)!;
        const t = posOf(boss);
        const top = t.y + bossSilhouetteRadius(scale);
        expect(top, `${label} tick ${i}: silhouette top`).toBeLessThanOrEqual(limit);
        // never parked on the player's lower-arena start area (dash slams excepted)
        if (st.current !== 'DASH_SLAM') expect(t.y, `${label}: core centre`).toBeGreaterThanOrEqual(-0.05);
      }
    };
    check('phase 1', 0, Math.round(2.2 * 60), BOSS_BASE_SCALE);
    qa.setBossPhase(2);
    check('phase 2', 30, Math.round(1.5 * 60), BOSS_BASE_SCALE);
    qa.setBossPhase(3);
    // the swell eases in while the core sinks into frame; from ~1.5s on it is fully framed
    check('phase 3', 90, Math.round(6 * 60), BOSS_BASE_SCALE * BOSS_P3_GROW);
  });
});

describe('Round 4 (4): destructible vs indestructible Overlord bullets', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(777));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  const makeCtx = () => {
    const destroyed: Array<{ id: number; fx?: string }> = [];
    const impacts: number[] = [];
    const ctx: CombatContext = {
      damagePlayer: () => {},
      damagePanel: () => {},
      destroyEntity: (e, fx) => {
        destroyed.push({ id: e.id as number, fx });
        ServiceLocator.getRegistry().destroyEntity(e.id as number);
      },
      spawnFX: () => {},
      spawnImpact: (x) => impacts.push(x),
      playAudio: () => {},
      playSpatialAudio: () => {},
      addTrauma: () => {},
      flashEntity: () => {},
    };
    return { ctx, destroyed, impacts };
  };

  const spawnShot = () =>
    ServiceLocator.getSpawner().spawnProjectile(0, -1, 0, 20, Faction.FRIENDLY, 2, 1, WeaponIDs.PLAYER_SPITTER);
  const spawnOrb = (id: string) =>
    ServiceLocator.getSpawner().spawnProjectile(0, 0, 0, -5, Faction.HOSTILE, 6, 2, id as typeof WeaponIDs.BOSS_ORB);

  it('a player shot pops a BOSS_ORB in one hit (pop effect, shot spent); BOSS_ORB_SOLID is immune', () => {
    h.qa.restoreArena(true);
    const { ctx, destroyed, impacts } = makeCtx();

    const shotA = spawnShot();
    const orb = spawnOrb(WeaponIDs.BOSS_ORB);
    handleBulletClash(shotA, orb, ctx);
    expect(orb.active).toBe(false);
    expect(shotA.active).toBe(false);
    expect(destroyed.find((d) => d.id === (orb.id as number))?.fx).toBe('IMPACT_WHITE');
    expect(impacts.length).toBeGreaterThanOrEqual(1);

    // either argument order
    const shotB = spawnShot();
    const orb2 = spawnOrb(WeaponIDs.BOSS_ORB);
    handleBulletClash(orb2, shotB, ctx);
    expect(orb2.active).toBe(false);

    const shotC = spawnShot();
    const solid = spawnOrb(WeaponIDs.BOSS_ORB_SOLID);
    const before = destroyed.length;
    handleBulletClash(shotC, solid, ctx);
    handleBulletClash(solid, shotC, ctx);
    expect(solid.active).toBe(true);
    expect(shotC.active).toBe(true);
    expect(destroyed.length).toBe(before);
  });

  const census = () => {
    let destructible = 0;
    let solid = 0;
    for (const p of ServiceLocator.getRegistry().getByTag(Tag.PROJECTILE)) {
      if (!p.active) continue;
      const id = p.getComponent<ProjectileData>(ComponentType.Projectile)?.configId;
      if (id === WeaponIDs.BOSS_ORB) destructible++;
      else if (id === WeaponIDs.BOSS_ORB_SOLID) solid++;
    }
    return { destructible, solid };
  };

  it('capture stills show both kinds: phase I mostly solid with destructible gates, phase III mixed', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    qa.stepSim(2.2);
    const s05 = census();
    expect(s05.solid).toBeGreaterThan(s05.destructible);
    expect(s05.destructible).toBeGreaterThanOrEqual(6);
    let t = qa.getTelemetry();
    expect(t.bossHp / t.bossMaxHp).toBeGreaterThan(0.85);

    qa.setBossPhase(2);
    qa.stepSim(1.5);
    qa.setBossPhase(3);
    qa.stepSim(2.6);
    const s06 = census();
    expect(s06.solid).toBeGreaterThanOrEqual(6);
    expect(s06.destructible).toBeGreaterThanOrEqual(6);
    t = qa.getTelemetry();
    expect(t.bossPhase).toBe(3);
    expect(t.bossHp).toBeGreaterThan(0);
  });

  it('in real fire, player shots pop gate orbs mid-flight (they no longer pass through)', () => {
    const { qa } = h;
    h.setFlags({ godMode: true });
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    // An orb that vanishes well inside the arena, with life left and away from the ship, was shot
    const live = new Map<number, { id: string; remaining: number; x: number; y: number }>();
    let popped = 0;
    let solidShotDown = 0;
    for (let i = 0; i < 60 * 4; i++) {
      qa.stepSim(TICK);
      const now = new Set<number>();
      for (const p of ServiceLocator.getRegistry().getByTag(Tag.PROJECTILE)) {
        if (!p.active) continue;
        const id = p.getComponent<ProjectileData>(ComponentType.Projectile)?.configId;
        if (id !== WeaponIDs.BOSS_ORB && id !== WeaponIDs.BOSS_ORB_SOLID) continue;
        const pos = posOf(p);
        now.add(p.id as number);
        live.set(p.id as number, {
          id,
          remaining: p.getComponent<LifetimeData>(ComponentType.Lifetime)?.remaining ?? 0,
          x: pos.x,
          y: pos.y,
        });
      }
      let px = 0;
      let py = 0;
      for (const e of ServiceLocator.getRegistry().getByTag(Tag.PLAYER)) {
        if (e.active && variantOf(e) === 'PLAYER') {
          px = posOf(e).x;
          py = posOf(e).y;
        }
      }
      for (const [eid, info] of live) {
        if (now.has(eid)) continue;
        live.delete(eid);
        const inside = Math.abs(info.x) < 16 && Math.abs(info.y) < 7.5;
        const awayFromShip = Math.hypot(info.x - px, info.y - py) > 2.5;
        if (!inside || !awayFromShip || info.remaining < 0.5) continue;
        if (info.id === WeaponIDs.BOSS_ORB) popped++;
        else solidShotDown++;
      }
    }
    expect(popped).toBeGreaterThanOrEqual(3);
    // Solid orbs are immune to player fire: none is ever lost mid-flight
    expect(solidShotDown).toBe(0);
  });
});

describe('Round 4 (5, 7): colour grammar and stale panel state', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(2024));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  it('stage accents walk green -> cobalt -> indigo -> red -> crimson (never yellow / amber / gold)', () => {
    expect(SECTOR_SCENARIOS.map((s) => s.accentColor)).toEqual([
      '#78F654',
      '#3D8BFF',
      '#5B5BFF',
      '#FF3B30',
      '#C8102E',
    ]);
    for (const s of SECTOR_SCENARIOS) {
      expect(STAGE_ACCENTS[s.id]).toBe(s.accentColor);
      expect(isGoldish(s.accentColor)).toBe(false);
    }
  });

  it('overclock shockwaves are green-white; hijack tethers amber #FF9F1A; telegraph rings never gold', () => {
    expect(OVERCLOCK_COLOR).toBe('#C8FF9E');
    expect(HIJACK_AMBER).toBe('#FF9F1A');
    for (const meta of Object.values(PANEL_BUFF_META)) expect(isGoldish(meta.accentColor)).toBe(false);

    const shock: string[] = [];
    const unsub = GameEventBus.subscribe(GameEvents.SHOCKWAVE, (p) => shock.push(p.color));
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('KERNEL_PANIC', true);
    h.moveMouse(0.58, 0.5);
    shock.length = 0;
    qa.triggerOverclock('identity');
    expect(shock).toContain('#C8FF9E');

    // A full stage + boss run: no logic-emitted ring, lane, beam or shockwave is gold
    for (let i = 0; i < 60 * 8; i++) {
      qa.stepSim(TICK);
      for (const r of TelegraphBuffer.rings) expect(isGoldish(r.color), `ring ${r.color}`).toBe(false);
      for (const b of TelegraphBuffer.beams) expect(isGoldish(b.color), `beam ${b.color}`).toBe(false);
      for (const t of TelegraphBuffer.tethers) {
        if (t.color !== HIJACK_AMBER) expect(isGoldish(t.color), `tether ${t.color}`).toBe(false);
      }
    }
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    qa.stepSim(2);
    qa.setBossPhase(2);
    for (let i = 0; i < 60 * 3; i++) {
      qa.stepSim(TICK);
      for (const l of TelegraphBuffer.lanes) expect(isGoldish(l.color), `lane ${l.color}`).toBe(false);
      for (const r of TelegraphBuffer.rings) expect(isGoldish(r.color), `ring ${r.color}`).toBe(false);
    }
    unsub();
    // Mitosis kills may ripple in the mitosis body's own yellow; nothing else may be gold
    const mitosis = [ENEMIES[EnemyTypes.MITOSIS].visual.color, ENEMIES[EnemyTypes.MITOSIS_SHARD].visual.color];
    const strays = shock.filter((c) => isGoldish(c) && !mitosis.includes(c));
    expect(strays).toEqual([]);
  });

  it('PANELS_RESET clears stale panel alerts on arena restore and on the sector climax', () => {
    const resets: Array<GameEventPayloads[GameEvents.PANELS_RESET]> = [];
    const unsub = GameEventBus.subscribe(GameEvents.PANELS_RESET, (p) => resets.push(p));
    const { qa } = h;

    // ART_DB goes offline...
    useGameStore.getState().damagePanel(PanelId.ART, 1000);
    expect(qa.getTelemetry().systemIntegrity).toBeLessThan(100);
    qa.restoreArena(true);
    expect(resets).toHaveLength(1);
    expect(resets[0].reason).toBe('ARENA_RESTORED');
    expect(resets[0].restored).toContain(PanelId.ART);

    // ...and on the boss-stage climax (natural hand-over path goes through the same protocol)
    useGameStore.getState().damagePanel(PanelId.VIDEO, 1000);
    qa.jumpScenario('BOSS_OVERLORD', true);
    expect(resets).toHaveLength(2);
    expect(resets[1].reason).toBe('SECTOR_CLIMAX');
    expect(resets[1].restored).toContain(PanelId.VIDEO);
    unsub();
  });
});
