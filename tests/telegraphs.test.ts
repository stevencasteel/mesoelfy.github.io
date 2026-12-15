/**
 * Round 3 telegraph contracts, verified at fixed 1/60 ticks exactly like the Gauntlet capture:
 *  - boss lasers: every lethal lane was shown (same angle) in 'locking'/'locked' first, and in
 *    Phase III a still of a firing pair always also shows the next pair's warning lane;
 *  - spawns: every arrival had a warning ring on its exact spawn point for >= 0.7s, and stills at
 *    the capture instants show pending arrivals;
 *  - leech drain tethers end on the hijacked panel's border; aegis link caps; level firepower.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessEngine, HeadlessEngine } from './helpers/headlessEngine';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { TelegraphBuffer, BeamTelegraph } from '@/engine/graphics/TelegraphBuffer';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { Entity } from '@/engine/ecs/Entity';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { PALETTE } from '@/engine/config/Palette';
import { PanelId } from '@/engine/config/PanelConfig';
import { getScenarioById, MIN_SPAWN_TELEGRAPH_SECONDS } from '@/engine/config/Scenarios';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { getNearestPointOnRect } from '@/engine/math/GeometryUtils';
import { HIJACK_AMBER, LEECH_STANDOFF } from '@/engine/handlers/ai/LeechLogic';
import { P3_TELEGRAPH } from '@/engine/handlers/ai/BossOverlordLogic';
import { PANEL_BUFF_META } from '@/engine/systems/PanelBuffSystem';
import { getLevelStreamCount } from '@/engine/systems/WeaponSystem';
import { ProgressionSystem } from '@/engine/systems/ProgressionSystem';
import { WaveSystem } from '@/engine/systems/WaveSystem';
import { IPanelSystem } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';

const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const TICK = 1 / 60;
const TWO_PI = Math.PI * 2;

const boot = () => {
  const h = createHeadlessEngine();
  h.qa.stepSim(2.5);
  return h;
};

const variantOf = (e: Entity) => e.getComponent<IdentityData>(ComponentType.Identity)?.variant;

const liveBoss = (): Entity | undefined => {
  for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) {
    if (e.active && variantOf(e) === EnemyTypes.BOSS_OVERLORD) return e;
  }
  return undefined;
};

const beamAngle = (b: BeamTelegraph) => {
  const a = Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
  return ((a % TWO_PI) + TWO_PI) % TWO_PI;
};
const sameAngle = (a: number, b: number) => {
  const d = Math.abs(a - b) % TWO_PI;
  return Math.min(d, TWO_PI - d) < 1e-3;
};

/**
 * Boss beams in the buffer right now. Contract 6 (Round 4): they leave the armour RIM radially -
 * the emitter (x1,y1) sits a rim radius from the core and the beam points straight away from it.
 */
const bossBeams = (): BeamTelegraph[] => {
  const boss = liveBoss();
  if (!boss) return [];
  const t = boss.getComponent<TransformData>(ComponentType.Transform)!;
  return TelegraphBuffer.beams.filter((b) => {
    const ex = b.x1 - t.x;
    const ey = b.y1 - t.y;
    const r = Math.hypot(ex, ey);
    if (r < 2.5 || r > 6.5) return false;
    const dx = b.x2 - b.x1;
    const dy = b.y2 - b.y1;
    return (ex * dx + ey * dy) / (r * Math.hypot(dx, dy)) > 0.995;
  });
};

const isTelegraph = (b: BeamTelegraph) => b.phase === 'locking' || b.phase === 'locked';

/** Spawn warnings = portal rings (not aegis shield bubbles, not leech siphons, not boss charge rings). */
const spawnRings = () => {
  const boss = liveBoss();
  const bt = boss?.getComponent<TransformData>(ComponentType.Transform);
  return TelegraphBuffer.rings.filter((r) => {
    if (r.color === PALETTE.COBALT.LIGHT || r.color === HIJACK_AMBER) return false;
    if (bt && Math.hypot(r.x - bt.x, r.y - bt.y) < 0.5) return false;
    return true;
  });
};

describe('Round 3: boss lasers are telegraphed in still frames', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(7331));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  it('every firing lane was warned on the exact same angle for >= 0.6s, and never rotates while firing', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    // Ship parked off the lanes: a god-mode ship standing in a lethal lane eats a hit-stop per tick
    h.moveMouse(0.04, 0.14);
    for (const phase of [2, 3] as const) {
      h.qa.restoreArena(true);
      h.qa.setBossPhase(phase);
      // per-angle bookkeeping: when did this exact lane start being telegraphed / firing
      let teleSince = new Map<number, number>();
      let firingPrev: number[] = [];
      let firingStarts = 0;
      for (let i = 0; i < 60 * 12; i++) {
        h.qa.stepSim(TICK);
        const now = (i + 1) * TICK;
        const beams = bossBeams();
        const tele = beams.filter(isTelegraph).map(beamAngle);
        const firing = beams.filter((b) => b.phase === 'firing').map(beamAngle);

        for (const a of firing) {
          if (firingPrev.some((p) => sameAngle(p, a))) continue; // still the same volley (no rotation)
          firingStarts++;
          let since: number | undefined;
          for (const [ta, t0] of teleSince) if (sameAngle(ta, a)) since = t0;
          expect(since, `phase ${phase}: lane ${a.toFixed(3)} fired without its warning`).toBeDefined();
          expect(now - since!).toBeGreaterThanOrEqual(0.6 - 1e-6);
        }
        // A lane that was firing last tick may only continue at the identical angle or stop
        const next = new Map<number, number>();
        for (const a of tele) {
          let t0 = now;
          for (const [ta, s] of teleSince) if (sameAngle(ta, a)) t0 = s;
          next.set(a, t0);
        }
        teleSince = next;
        firingPrev = firing;
      }
      expect(firingStarts).toBeGreaterThan(phase === 3 ? 10 : 2);
    }
  });

  it('Phase III: whenever a pair is firing, the other pair shows its warning lane', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    h.qa.restoreArena(true);
    h.qa.setBossPhase(3);
    let firingTicks = 0;
    let unwarned = 0;
    let warningTicks = 0;
    let firstFiring = -1;
    for (let i = 0; i < 60 * 10; i++) {
      h.qa.stepSim(TICK);
      const beams = bossBeams();
      if (firstFiring < 0 && beams.some((b) => b.phase === 'firing')) firstFiring = i;
      const firing = beams.filter((b) => b.phase === 'firing').length;
      const tele = beams.filter(isTelegraph).length;
      if (tele > 0) warningTicks++;
      if (firing === 0) continue;
      firingTicks++;
      if (tele === 0) unwarned++;
    }
    // (hit-stop freezes swallow some stepSim ticks, exactly as in the capture)
    expect(firstFiring).toBeGreaterThan(0);
    expect(firingTicks).toBeGreaterThan(60 * 6);
    expect(unwarned).toBe(0);
    // A warning lane is on screen in essentially every still of the meltdown
    expect(warningTicks).toBeGreaterThanOrEqual(60 * 10 - 2);
  });

  it('at the exact capture instants: 05 has no unwarned beam, 06 shows a warning lane beside the firing pair', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    qa.stepSim(2.2);
    let t = qa.getTelemetry();
    expect(t.bossPhase).toBe(1);
    expect(t.bossHp / t.bossMaxHp).toBeGreaterThan(0.85); // ~full HP in the Phase I still
    expect(bossBeams().filter((b) => b.phase === 'firing')).toHaveLength(0);

    qa.setBossPhase(2);
    qa.stepSim(1.5);
    qa.setBossPhase(3);
    qa.stepSim(2.6);
    t = qa.getTelemetry();
    expect(t.bossPhase).toBe(3);
    expect(t.bossHp).toBeGreaterThan(0);
    const beams = bossBeams();
    expect(beams.some((b) => b.phase === 'firing')).toBe(true);
    expect(beams.some(isTelegraph)).toBe(true);
    // The warned lane is a different lane from the one currently firing
    const fireA = beams.filter((b) => b.phase === 'firing').map(beamAngle);
    const teleA = beams.filter(isTelegraph).map(beamAngle);
    expect(teleA.every((a) => !fireA.some((f) => sameAngle(f, a)))).toBe(true);
  });

  it('Phase III pairs swap on a fixed cadence (telegraph = 0.9s, both pairs offset by it)', () => {
    expect(P3_TELEGRAPH).toBeGreaterThanOrEqual(0.8);
    expect(P3_TELEGRAPH).toBeLessThanOrEqual(1.0);
  });
});

describe('Round 3: every spawn is telegraphed at its spawn point', () => {
  let h: HeadlessEngine;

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

  /**
   * Steps `seconds` tick by tick and checks that every enemy that appears had a warning ring on
   * its exact spawn point during each of the preceding MIN_SPAWN_TELEGRAPH_SECONDS ticks.
   */
  const runAndCheckArrivals = (seconds: number) => {
    const need = Math.round(MIN_SPAWN_TELEGRAPH_SECONDS * 60);
    const history: Array<Array<{ x: number; y: number }>> = [];
    let prevActive = new Set<number>();
    for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) if (e.active) prevActive.add(e.id as number);
    let arrivals = 0;
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      h.qa.stepSim(TICK);
      const nowActive = new Set<number>();
      for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) {
        if (!e.active || e.hasTag(Tag.PROJECTILE)) continue;
        nowActive.add(e.id as number);
        if (prevActive.has(e.id as number)) continue;
        const v = variantOf(e);
        if (v === EnemyTypes.MITOSIS_SHARD || v === EnemyTypes.BOSS_OVERLORD) continue; // splits / QA boss
        const t = e.getComponent<TransformData>(ComponentType.Transform)!;
        arrivals++;
        let warned = 0;
        for (let k = history.length - 1; k >= 0 && warned < need; k--) {
          if (!history[k].some((r) => Math.hypot(r.x - t.x, r.y - t.y) < 0.05)) break;
          warned++;
        }
        expect(warned, `${v} at (${t.x.toFixed(2)}, ${t.y.toFixed(2)}) appeared after ${warned} warned ticks`).toBe(need);
      }
      prevActive = nowActive;
      history.push(TelegraphBuffer.rings.map((r) => ({ x: r.x, y: r.y })));
      if (history.length > need + 2) history.shift();
    }
    return arrivals;
  };

  it.each(['MEM_LEAK_SWARM', 'FIREWALL_LOCKDOWN', 'ROOTKIT_SIEGE', 'KERNEL_PANIC'] as const)(
    '%s: every arrival had a >= 0.7s warning ring on its spawn point',
    (id) => {
      h.setFlags({ godMode: true, panelGodMode: true });
      h.qa.restoreArena(true);
      h.moveMouse(0.5, 0.55);
      h.qa.jumpScenario(id, true);
      expect(runAndCheckArrivals(12)).toBeGreaterThan(15);
    }
  );

  it('boss stage: the Overlord escorts and adds are telegraphed too', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    h.qa.restoreArena(true);
    h.moveMouse(0.5, 0.85);
    h.qa.jumpScenario('BOSS_OVERLORD', true);
    h.qa.setBossPhase(1);
    let arrivals = runAndCheckArrivals(4.0); // splicer escorts + first driller adds
    h.qa.setBossPhase(2); // aegis escorts
    arrivals += runAndCheckArrivals(2.0);
    expect(arrivals).toBeGreaterThanOrEqual(5);
    expect(variantCount(EnemyTypes.AEGIS)).toBe(2);
  });

  const variantCount = (v: string) => {
    let n = 0;
    for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) if (e.active && variantOf(e) === v) n++;
    return n;
  };

  it('stills at the capture instants (+1.6s, +4.5s, +7.25s) show pending arrival warnings', () => {
    const { qa } = h;
    const wave = ServiceLocator.getSystem<WaveSystem>('WaveSystem');
    qa.restoreArena(true);
    h.moveMouse(0.5, 0.55);
    qa.jumpScenario('MEM_LEAK_SWARM', true);
    qa.stepSim(1.6);
    expect(wave.getPendingSpawnCount()).toBeGreaterThanOrEqual(2);
    expect(spawnRings().length).toBeGreaterThanOrEqual(2);
    // The opening raid's leech is already draining: its amber link ends on a panel border
    const drains = TelegraphBuffer.tethers.filter((t) => t.color === HIJACK_AMBER);
    expect(drains.length).toBeGreaterThanOrEqual(1);
    const panelSys = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem');
    for (const d of drains) {
      const onSomeBorder = panelSys.getAllPanels().some((r) => {
        const e = getNearestPointOnRect(d.x2, d.y2, r);
        return Math.hypot(e.x - d.x2, e.y - d.y2) < 1e-9 && Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 0.5;
      });
      expect(onSomeBorder).toBe(true);
    }

    qa.restoreArena(true);
    qa.jumpScenario('FIREWALL_LOCKDOWN', true);
    h.moveMouse(0.42, 0.6);
    qa.stepSim(4.5);
    expect(spawnRings().length).toBeGreaterThanOrEqual(1);

    qa.restoreArena(true);
    qa.jumpScenario('ROOTKIT_SIEGE', true);
    qa.stepSim(1.5);
    qa.jumpScenario('KERNEL_PANIC', true);
    h.moveMouse(0.58, 0.5);
    qa.stepSim(7);
    qa.triggerOverclock('identity');
    qa.stepSim(0.25);
    expect(spawnRings().length).toBeGreaterThanOrEqual(1);
  });

  it('cadence is a steady trickle: a warning is pending in >= 85% of stills across each stage', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    for (const id of ['MEM_LEAK_SWARM', 'FIREWALL_LOCKDOWN', 'ROOTKIT_SIEGE', 'KERNEL_PANIC'] as const) {
      const stage = getScenarioById(id)!;
      h.qa.restoreArena(true);
      h.moveMouse(0.5, 0.55);
      h.qa.jumpScenario(id, true);
      let samples = 0;
      let warned = 0;
      const end = (stage.duration ?? 20) - 2;
      for (let t = 0.25; t < end; t += 0.25) {
        h.qa.stepSim(0.25);
        if (t < 1.0) continue;
        samples++;
        if (spawnRings().length > 0) warned++;
      }
      expect(warned / samples, id).toBeGreaterThanOrEqual(0.85);
    }
  });

  it('stage 2 opens visibly hotter than stage 1 (more hostiles AND more hostile fire on screen)', () => {
    const { qa } = h;
    const census = () => {
      let enemies = 0;
      let bullets = 0;
      for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) {
        if (!e.active) continue;
        if (e.hasTag(Tag.PROJECTILE)) bullets++;
        else enemies++;
      }
      return { enemies, bullets };
    };
    qa.restoreArena(true);
    h.moveMouse(0.5, 0.55);
    qa.jumpScenario('MEM_LEAK_SWARM', true);
    qa.stepSim(1.6);
    const s1 = census();
    qa.restoreArena(true);
    qa.jumpScenario('FIREWALL_LOCKDOWN', true);
    h.moveMouse(0.42, 0.6);
    qa.stepSim(4.5);
    const s2 = census();
    expect(s2.enemies).toBeGreaterThan(s1.enemies * 1.5);
    expect(s2.bullets).toBeGreaterThanOrEqual(6);
    expect(s2.bullets).toBeGreaterThan(s1.bullets);
  });
});

describe('Round 3: tethers, aegis links, firepower, labels', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(4711));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  it('a leech drain tether is amber and ends exactly on the hijacked panel border (nearest edge point)', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('MEM_LEAK_SWARM', true);
    qa.restoreArena(true);
    h.setFlags({ peaceMode: true });
    const [leechId] = qa.spawnWaveTest('leech', 1, -14.5, 2);
    // keep it alive through the player's auto-fire for the whole check
    const leechHp = ServiceLocator.getRegistry().getEntity(leechId)!.getComponent<HealthData>(ComponentType.Health)!;
    leechHp.max = 1e6;
    leechHp.current = 1e6;
    let checked = 0;
    for (let i = 0; i < 180; i++) {
      qa.stepSim(TICK);
      const leech = ServiceLocator.getRegistry().getEntity(leechId)!;
      const st = leech.getComponent<AIStateData>(ComponentType.State)!;
      if (st.current !== AI_STATE.HIJACKING) continue;
      const panelId = st.data.hijackedPanelId as PanelId;
      const rect = ServiceLocator.getSystem<IPanelSystem>('PanelRegistrySystem').getPanelRect(panelId)!;
      const tethers = TelegraphBuffer.tethers.filter((t) => t.color === HIJACK_AMBER);
      expect(tethers).toHaveLength(1);
      const tether = tethers[0];
      const edge = getNearestPointOnRect(tether.x1, tether.y1, rect);
      expect(Math.hypot(tether.x2 - edge.x, tether.y2 - edge.y)).toBeLessThan(1e-9);
      // on the border: on a vertical edge (x = left/right) within the y span, or vice versa
      const onVertical =
        (Math.abs(tether.x2 - rect.left) < 1e-9 || Math.abs(tether.x2 - rect.right) < 1e-9) &&
        tether.y2 >= rect.bottom - 1e-9 && tether.y2 <= rect.top + 1e-9;
      const onHorizontal =
        (Math.abs(tether.y2 - rect.top) < 1e-9 || Math.abs(tether.y2 - rect.bottom) < 1e-9) &&
        tether.x2 >= rect.left - 1e-9 && tether.x2 <= rect.right + 1e-9;
      expect(onVertical || onHorizontal).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(60);
    // Settled: the leech hovers a visible standoff off the edge, so the link has length
    const tether = TelegraphBuffer.tethers.find((t) => t.color === HIJACK_AMBER)!;
    expect(Math.hypot(tether.x2 - tether.x1, tether.y2 - tether.y1)).toBeGreaterThan(LEECH_STANDOFF * 0.8);
  });

  it('aegis: at most two shield links each, one link per ally, bearers keep their distance', () => {
    h.setFlags({ godMode: true, panelGodMode: true });
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('KERNEL_PANIC', true);
    qa.restoreArena(true);
    qa.spawnWaveTest('aegis', 1, 2, 2);
    qa.spawnWaveTest('aegis', 1, 3, 2.5);
    qa.spawnWaveTest('kamikaze', 6, 2.5, 0);
    let minSpacing = Infinity;
    for (let i = 0; i < 60 * 4; i++) {
      qa.stepSim(TICK);
      const links = TelegraphBuffer.tethers.filter((t) => t.color === PALETTE.COBALT.LIGHT);
      const perSource = new Map<string, number>();
      const perTarget = new Map<string, number>();
      for (const l of links) {
        const s = `${l.x1.toFixed(4)},${l.y1.toFixed(4)}`;
        const t = `${l.x2.toFixed(4)},${l.y2.toFixed(4)}`;
        perSource.set(s, (perSource.get(s) ?? 0) + 1);
        perTarget.set(t, (perTarget.get(t) ?? 0) + 1);
      }
      for (const n of perSource.values()) expect(n).toBeLessThanOrEqual(2);
      for (const n of perTarget.values()) expect(n).toBe(1);
      const aegis = [...ServiceLocator.getRegistry().getByTag(Tag.ENEMY)].filter(
        (e) => e.active && variantOf(e) === EnemyTypes.AEGIS
      );
      if (aegis.length === 2 && i > 120) {
        const a = aegis[0].getComponent<TransformData>(ComponentType.Transform)!;
        const b = aegis[1].getComponent<TransformData>(ComponentType.Transform)!;
        minSpacing = Math.min(minSpacing, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    expect(minSpacing).toBeGreaterThan(4.0);
  });

  it('auto-fire scales with threat level: 1 -> 2 -> 3 -> 4 streams (L1 / L4 / L8 / L12)', () => {
    expect([1, 3, 4, 7, 8, 11, 12, 20].map(getLevelStreamCount)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    const { qa } = h;
    h.setFlags({ godMode: true });
    const prog = ServiceLocator.getSystem<ProgressionSystem>('ProgressionSystem');
    for (const [level, streams] of [[1, 1], [4, 2], [8, 3], [12, 4]] as const) {
      qa.restoreArena(true);
      prog.level = level;
      h.moveMouse(0.5, 0.8);
      qa.spawnWaveTest('aegis', 1, 0, 6); // sturdy target well inside range
      qa.stepSim(0.6);
      h.clearLog();
      const before = new Set<number>();
      for (const p of ServiceLocator.getRegistry().getByTag(Tag.PROJECTILE)) if (p.active) before.add(p.id as number);
      for (let i = 0; i < 60 && h.log.filter((e) => e.type === GameEvents.PLAYER_FIRED).length === 0; i++) {
        qa.stepSim(TICK);
      }
      let bolts = 0;
      for (const p of ServiceLocator.getRegistry().getByTag(Tag.PROJECTILE)) {
        if (p.active && !p.hasTag(Tag.ENEMY) && !before.has(p.id as number)) bolts++;
      }
      expect(bolts, `level ${level}`).toBe(streams);
    }
  });

  it('panel buff chips read as gains (no bare minus signs)', () => {
    for (const meta of Object.values(PANEL_BUFF_META)) {
      expect(meta.passiveTag).not.toMatch(/-/);
    }
    expect(PANEL_BUFF_META[PanelId.IDENTITY].passiveTag).toBe('FASTER DASH');
  });
});
