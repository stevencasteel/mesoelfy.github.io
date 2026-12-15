import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessEngine, HeadlessEngine } from './helpers/headlessEngine';
import { GameEvents } from '@/engine/signals/GameEvents';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { HealthSystem } from '@/engine/systems/HealthSystem';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { Entity } from '@/engine/ecs/Entity';
import { EnemyTypes } from '@/engine/config/Identifiers';

/** Deterministic Math.random so spawn formations / jitter are reproducible. */
const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const countOf = (h: HeadlessEngine, type: GameEvents) => h.log.filter((e) => e.type === type).length;

const liveBosses = (): Entity[] => {
  const out: Entity[] = [];
  for (const e of ServiceLocator.getRegistry().getByTag(Tag.ENEMY)) {
    if (!e.active) continue;
    if (e.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.BOSS_OVERLORD) out.push(e);
  }
  return out;
};

/** Same boot as the capture: skipBoot, then ~2.5s of live frames before the first restore. */
const boot = () => {
  const h = createHeadlessEngine();
  h.qa.stepSim(2.5);
  return h;
};

describe('Stage director / OVERLORD_CORE invariants', () => {
  let h: HeadlessEngine;

  beforeEach(() => {
    vi.spyOn(Math, 'random').mockImplementation(mulberry32(1337));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h = boot();
  });

  afterEach(() => {
    h.dispose();
    vi.restoreAllMocks();
  });

  it('survives the exact Gauntlet capture sequence (05 -> 06) with one boss and coherent logs', () => {
    const { qa } = h;
    qa.restoreArena(true);
    h.clearLog();
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.stepSim(0.1); // live rAF frames between page.evaluate calls
    qa.setBossPhase(1);
    h.moveMouse(0.5, 0.72);
    qa.stepSim(2.2);

    let t = qa.getTelemetry();
    expect(liveBosses()).toHaveLength(1);
    expect(t.scenario).toBe('BOSS_OVERLORD');
    expect(t.sector).toBe(1);
    expect(t.bossPhase).toBe(1);
    expect(t.bossHp / t.bossMaxHp).toBeGreaterThan(0.85); // healthy, not melted
    expect(t.stageTimer).toBeGreaterThan(2.0);
    expect(countOf(h, GameEvents.BOSS_SPAWNED)).toBe(1);
    expect(countOf(h, GameEvents.BOSS_PHASE_CHANGED)).toBe(1);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
    const spawned = h.log.find((e) => e.type === GameEvents.BOSS_SPAWNED)!.payload as { name: string };
    expect(spawned.name).toBe('OVERLORD_CORE');

    qa.setBossPhase(3);
    qa.stepSim(2.6);
    t = qa.getTelemetry();
    expect(liveBosses()).toHaveLength(1);
    expect(t.scenario).toBe('BOSS_OVERLORD');
    expect(t.sector).toBe(1);
    expect(t.bossPhase).toBe(3);
    expect(t.bossHp).toBeGreaterThan(0);
    expect(countOf(h, GameEvents.BOSS_PHASE_CHANGED)).toBe(2);
    expect(countOf(h, GameEvents.BOSS_SPAWNED)).toBe(1);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
    expect(countOf(h, GameEvents.SCENARIO_CHANGED)).toBe(1);
  });

  it('never destroys or "defeats" the boss through body contact (alive or dead player, daemons)', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    h.clearLog();
    const boss = liveBosses()[0];
    const bt = boss.getComponent<TransformData>(ComponentType.Transform)!;

    // Ram the boss with a live ship for 1.5s
    for (let i = 0; i < 90; i++) {
      h.moveMouse((bt.x + 20) / 40, (11.25 - bt.y) / 22.5);
      qa.stepSim(1 / 60);
    }
    expect(boss.active).toBe(true);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
    // i-frames: at most ~1 contact hit per 0.9s
    expect(countOf(h, GameEvents.PLAYER_HIT)).toBeLessThanOrEqual(3);

    // Kill the player; the ghost cursor must pass straight through the boss
    const health = ServiceLocator.getSystem<HealthSystem>('HealthSystem');
    health.hitInvulnTimer = 0;
    health.damagePlayer(999);
    expect(qa.getTelemetry().playerHealth).toBe(0);
    for (let i = 0; i < 60; i++) {
      h.moveMouse((bt.x + 20) / 40, (11.25 - bt.y) / 22.5);
      qa.stepSim(1 / 60);
    }
    expect(boss.active).toBe(true);
    expect(liveBosses()).toHaveLength(1);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
    expect(qa.getTelemetry().sector).toBe(1);
  });

  it('wiping the arena removes the boss without counting a kill; boss stage re-summons it', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    qa.stepSim(0.5);
    h.clearLog();
    qa.restoreArena(true);
    expect(liveBosses()).toHaveLength(0);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
    qa.stepSim(2.0);
    const t = qa.getTelemetry();
    expect(t.sector).toBe(1);
    expect(t.scenario).toBe('BOSS_OVERLORD');
    expect(liveBosses()).toHaveLength(1); // telegraphed back in, not soft-locked
    expect(countOf(h, GameEvents.BOSS_SPAWNED)).toBe(1);
  });

  it('a real kill advances the sector exactly once, after the victory breather', () => {
    const { qa } = h;
    h.setFlags({ godMode: true, panelGodMode: true });
    qa.restoreArena(true);
    qa.jumpScenario('BOSS_OVERLORD', true);
    h.moveMouse(0.5, 0.75);
    qa.setBossPhase(3); // final phase (a burst can never skip phases, so start the kill there)
    qa.stepSim(1.0);
    h.clearLog();
    const boss = liveBosses()[0];
    const hp = boss.getComponent<HealthData>(ComponentType.Health)!;
    // Leave it one hit from death; the player's auto-fire finishes it through the normal combat path
    hp.current = 0.5;
    for (let i = 0; i < 600 && countOf(h, GameEvents.BOSS_DEFEATED) === 0; i++) qa.stepSim(1 / 60);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(1);
    expect(liveBosses()).toHaveLength(0);
    expect(qa.getTelemetry().sector).toBe(1); // breather still reads the cleared sector

    qa.stepSim(5.0);
    const t = qa.getTelemetry();
    expect(t.sector).toBe(2);
    expect(t.scenario).toBe('MEM_LEAK_SWARM');
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(1);
    expect(countOf(h, GameEvents.SECTOR_CLEARED)).toBe(1);
  });

  it('natural run: KERNEL_PANIC hands over to exactly one telegraphed boss, scenario locked while it lives', () => {
    const { qa } = h;
    h.setFlags({ godMode: true, panelGodMode: true });
    qa.restoreArena(true);
    qa.jumpScenario('KERNEL_PANIC', true);
    h.clearLog();
    let maxBosses = 0;
    let bossAliveOffStage = false;
    for (let i = 0; i < 900; i++) {
      qa.stepSim(0.1);
      const n = liveBosses().length;
      maxBosses = Math.max(maxBosses, n);
      if (n > 0 && qa.getTelemetry().scenario !== 'BOSS_OVERLORD') bossAliveOffStage = true;
      if (n > 0 && qa.getTelemetry().stageTimer > 10) break;
    }
    expect(maxBosses).toBe(1);
    expect(bossAliveOffStage).toBe(false);
    expect(countOf(h, GameEvents.BOSS_SPAWNED)).toBe(1);
    expect(countOf(h, GameEvents.BOSS_DEFEATED)).toBe(0);
  });

  it('every boss laser telegraphs (locking/locked) for >= 0.6s before firing', () => {
    const { qa } = h;
    h.setFlags({ godMode: true, panelGodMode: true });
    for (const phase of [2, 3] as const) {
      qa.restoreArena(true);
      qa.setBossPhase(phase);
      let telegraphStart = -1;
      let prev: 'none' | 'tele' | 'firing' = 'none';
      let firings = 0;
      for (let i = 0; i < 60 * 12; i++) {
        qa.stepSim(1 / 60);
        const now = i / 60;
        const boss = liveBosses()[0];
        if (!boss) continue;
        const bt = boss.getComponent<TransformData>(ComponentType.Transform)!;
        let cur: 'none' | 'tele' | 'firing' = 'none';
        for (const b of TelegraphBuffer.beams) {
          // Boss beams originate at the core (it may have drifted a little since the AI tick)
          if (Math.hypot(b.x1 - bt.x, b.y1 - bt.y) > 0.6) continue;
          cur = b.phase === 'firing' ? 'firing' : cur === 'firing' ? 'firing' : 'tele';
        }
        if (cur === 'tele' && prev !== 'tele') telegraphStart = now;
        if (cur === 'firing' && prev !== 'firing') {
          firings++;
          expect(prev).toBe('tele');
          expect(now - telegraphStart).toBeGreaterThanOrEqual(0.6 - 1e-6);
        }
        prev = cur;
      }
      expect(firings).toBeGreaterThan(1);
    }
  });
});

describe('Player survivability & death rules', () => {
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

  it.each([
    ['MEM_LEAK_SWARM', 0.5, 0.55, 8],
    ['FIREWALL_LOCKDOWN', 0.42, 0.6, 8],
    ['KERNEL_PANIC', 0.58, 0.5, 8],
  ] as const)('a stationary ship survives the %s opening and still takes damage', (id, fx, fy, seconds) => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario(id, true);
    h.moveMouse(fx, fy);
    h.clearLog();
    let minHp = Infinity;
    for (let i = 0; i < seconds * 10; i++) {
      qa.stepSim(0.1);
      minHp = Math.min(minHp, qa.getTelemetry().playerHealth);
    }
    expect(minHp).toBeGreaterThan(0);
    const t = qa.getTelemetry();
    expect(t.playerHealth).toBeLessThan(t.playerMaxHealth); // tension: it does get hurt
    expect(countOf(h, GameEvents.PLAYER_DIED)).toBe(0);
  });

  it('post-hit i-frames gate overlapping damage and are exposed as PLAYER_INVULN', () => {
    h.qa.restoreArena(true);
    h.setFlags({ peaceMode: true }); // quiet arena: only the scripted hits below
    const health = ServiceLocator.getSystem<HealthSystem>('HealthSystem');
    health.damagePlayer(3);
    expect(health.playerHealth).toBe(17);
    health.damagePlayer(3); // swallowed by i-frames
    expect(health.playerHealth).toBe(17);
    h.qa.stepSim(1 / 60);
    const invuln = h.qa.getTelemetry().playerInvuln;
    expect(invuln).toBeGreaterThan(0.7);
    expect(invuln).toBeLessThanOrEqual(1.0);
    h.qa.stepSim(1.0);
    expect(h.qa.getTelemetry().playerInvuln).toBe(0);
    health.damagePlayer(3);
    expect(health.playerHealth).toBe(14);
  });

  it('overdrive cannot start while dead and ends the instant the ship dies', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('MEM_LEAK_SWARM', true);
    const health = ServiceLocator.getSystem<HealthSystem>('HealthSystem');

    qa.setOverdrive(100);
    h.pressOverdriveKey();
    qa.stepSim(0.1);
    expect(qa.getTelemetry().overdriveActive).toBe(true);

    health.damagePlayer(999);
    expect(qa.getTelemetry().overdriveActive).toBe(false);
    qa.stepSim(0.1);
    expect(qa.getTelemetry().overdriveActive).toBe(false);

    qa.setOverdrive(100);
    h.pressOverdriveKey();
    qa.stepSim(0.2);
    expect(qa.getTelemetry().overdriveActive).toBe(false);

    // restoreArena revives cleanly: full HP, no reboot progress, no i-frames, no surge
    qa.restoreArena(true);
    const t = qa.getTelemetry();
    expect(t.playerHealth).toBe(t.playerMaxHealth);
    expect(t.playerReboot).toBe(0);
    expect(t.playerInvuln).toBe(0);
    expect(t.overdriveActive).toBe(false);
  });

  it('an overclock purges the hijack on that panel (and its leech)', () => {
    const { qa } = h;
    qa.restoreArena(true);
    qa.jumpScenario('MEM_LEAK_SWARM', true);
    qa.restoreArena(true); // quiet arena, scenario timeline continues
    const [leechId] = qa.spawnWaveTest('leech', 1, -11.5, 4);
    for (let i = 0; i < 120 && !qa.getTelemetry().panelHijacks.includes('identity' as never); i++) {
      qa.stepSim(1 / 30);
    }
    expect(qa.getTelemetry().panelHijacks).toContain('identity');
    h.clearLog();

    expect(qa.triggerOverclock('identity')).toBe(true);
    qa.stepSim(0.25);
    const t = qa.getTelemetry();
    expect(t.panelHijacks).not.toContain('identity');
    expect(t.panelOverclocks).toContain('identity');
    expect(ServiceLocator.getRegistry().getEntity(leechId)?.active ?? false).toBe(false);
    expect(countOf(h, GameEvents.PANEL_PURGED)).toBe(1);
  });
});
