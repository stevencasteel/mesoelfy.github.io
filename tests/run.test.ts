import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessEngine, HeadlessEngine, WORLD } from './helpers/headlessEngine';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { runModifiers } from '@/engine/run/runModifiers';
import { rollDraft, UPGRADE_IDS, UPGRADES } from '@/engine/run/upgrades';
import { MAX_ACTIVE_ENEMIES, SECTOR_SCENARIOS } from '@/engine/config/Scenarios';
import { PanelId } from '@/engine/config/PanelConfig';
import { Tag } from '@/engine/ecs/types';
import type { PanelRegistrySystem } from '@/engine/systems/PanelRegistrySystem';
import type { WaveSystem } from '@/engine/systems/WaveSystem';

const TICK = 1 / 60;
let h: HeadlessEngine;
const waves = () => ServiceLocator.getSystem<WaveSystem>('WaveSystem');
const events = (type: GameEvents) => h.log.filter((e) => e.type === type);
const restoreArt = () => useGameStore.getState().healPanel(PanelId.ART, 100);

/** Steps until `done`, failing loudly after `limit` seconds. */
const stepUntil = (done: () => boolean, limit = 60) => {
  for (let i = 0; i < limit / TICK; i++) {
    if (done()) return;
    h.qa.stepSim(TICK);
  }
  throw new Error('condition never met');
};

/** Plays the current wave by destroying everything that arrives, until it reports cleared. */
const clearWave = () => {
  const before = events(GameEvents.WAVE_CLEARED).length;
  stepUntil(() => {
    h.killAll();
    return events(GameEvents.WAVE_CLEARED).length > before;
  }, 90);
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h = createHeadlessEngine();
  h.setFlags({ godMode: true, panelGodMode: true });
});

afterEach(() => {
  h.stop();
  h.dispose();
  vi.restoreAllMocks();
});

describe('run lifecycle', () => {
  it('nothing happens until a run starts', () => {
    h.qa.stepSim(10);
    expect(h.hostiles()).toHaveLength(0);
    expect(GameStream.get('RUN_ACTIVE')).toBe(0);
    expect(GameStream.get('SYSTEM_INTEGRITY')).toBe(100);
  });

  it('opens with one window down and waits for the player to restore it', () => {
    h.start();
    expect(GameStream.get('PANEL_DEAD_ART')).toBe(1);
    h.qa.stepSim(8);
    expect(h.hostiles()).toHaveLength(0);
    restoreArt();
    stepUntil(() => h.hostiles().length > 0, 6);
  });

  it('reboots a downed window in about three seconds of holding the cursor on it', () => {
    h.start();
    const art = ServiceLocator.getSystem<PanelRegistrySystem>('PanelRegistrySystem').getPanelRect(PanelId.ART)!;
    h.moveMouse(art.x / WORLD.width + 0.5, 0.5 - art.y / WORLD.height);
    h.qa.stepSim(2.5);
    expect(GameStream.get('PANEL_DEAD_ART')).toBe(1);
    h.qa.stepSim(1.5);
    expect(GameStream.get('PANEL_DEAD_ART')).toBe(0);
  });

  it('does not hold the first wave forever', () => {
    h.start();
    stepUntil(() => h.hostiles().length > 0, 20);
  });

  it('warns at every spawn point before anything materializes', () => {
    h.start();
    restoreArt();
    let ringSeenAt = -1;
    let time = 0;
    stepUntil(() => {
      time += TICK;
      if (ringSeenAt < 0 && TelegraphBuffer.rings.length > 0) ringSeenAt = time;
      return h.hostiles().length > 0;
    }, 20);
    expect(ringSeenAt).toBeGreaterThan(0);
    expect(time - ringSeenAt).toBeGreaterThan(0.7);
  });

  it('clears six waves in order and ends in victory', () => {
    h.start();
    restoreArt();
    for (let wave = 1; wave < SECTOR_SCENARIOS.length; wave++) {
      expect(waves().getCurrentScenarioInfo().stageIndex).toBe(wave - 1);
      clearWave();
      h.next('RAPID');
    }
    stepUntil(() => waves().isBossAlive(), 20);
    stepUntil(() => {
      h.killAll();
      return events(GameEvents.RUN_WON).length > 0;
    }, 30);
    expect(events(GameEvents.WAVE_CLEARED)).toHaveLength(SECTOR_SCENARIOS.length - 1);
  });

  it('a new run carries nothing over', () => {
    h.start();
    restoreArt();
    clearWave();
    h.next('SPLIT');
    stepUntil(() => h.hostiles().length > 0, 20);
    expect(runModifiers.extraStreams).toBe(1);

    h.start();
    expect(h.hostiles()).toHaveLength(0);
    expect(runModifiers.extraStreams).toBe(0);
    expect(waves().getCurrentScenarioInfo().stageIndex).toBe(0);
    expect(GameStream.get('SCORE')).toBe(0);
  });

  it('ends in defeat when every window is offline', () => {
    h.start();
    useGameStore.getState().destroyAllPanels();
    h.qa.stepSim(0.2);
    expect(events(GameEvents.GAME_OVER)).toHaveLength(1);
  });
});

describe('upgrades', () => {
  it('applies to the live run', () => {
    h.start();
    restoreArt();
    clearWave();
    h.next('HEAVY');
    expect(useGameStore.getState().spitter.damageLevel).toBe(1);
    clearWave();
    h.next('HULL');
    h.qa.stepSim(TICK);
    expect(GameStream.get('PLAYER_MAX_HEALTH')).toBe(26);
    expect(GameStream.get('PLAYER_HEALTH')).toBe(26);
  });

  it('deals three distinct cards, always one weapon, and offers a lifeline when the OS is hurt', () => {
    for (let i = 0; i < 200; i++) {
      const offer = rollDraft({}, i % 2 === 0 ? 100 : 40);
      expect(new Set(offer).size).toBe(3);
      expect(offer.some((id) => UPGRADES[id].kind === 'weapon')).toBe(true);
      expect(offer.includes('RESTORE')).toBe(i % 2 !== 0);
    }
  });

  it('stops offering maxed upgrades', () => {
    const taken = Object.fromEntries(UPGRADE_IDS.filter((id) => id !== 'PATCH').map((id) => [id, UPGRADES[id].max]));
    expect(rollDraft(taken, 100)).toEqual(['PATCH']);
  });
});

describe('boss', () => {
  it('always shows a laser for at least 0.6s before it fires', () => {
    h.start();
    h.qa.jumpScenario('BOSS_OVERLORD', true);
    h.qa.setBossPhase(2);
    let warned = 0;
    let fired = 0;
    for (let i = 0; i < 60 * 14; i++) {
      h.qa.stepSim(TICK);
      const phases = TelegraphBuffer.beams.map((b) => b.phase);
      if (phases.includes('firing')) {
        expect(warned).toBeGreaterThanOrEqual(0.6);
        fired++;
      } else if (phases.length) warned += TICK;
      else warned = 0;
    }
    expect(fired).toBeGreaterThan(0);
  });
});

describe('pacing', () => {
  const spawnX = () => h.hostiles().map((e) => e.x).sort((a, b) => a - b);

  it('brings the next group forward once the arena is empty', () => {
    h.start();
    restoreArt();
    stepUntil(() => waves().getCurrentScenarioInfo().state === 'active', 20);
    let empty = 0;
    let longest = 0;
    stepUntil(() => {
      h.killAll();
      empty = h.hostiles().length === 0 && waves().getPendingSpawnCount() === 0 ? empty + TICK : 0;
      longest = Math.max(longest, empty);
      return waves().getCurrentScenarioInfo().state !== 'active';
    }, 60);
    expect(longest).toBeLessThan(1);
  });

  it('opens with an even line across the top, not a random scatter', () => {
    h.start();
    restoreArt();
    h.moveMouse(0.5, 0.95);
    const first = SECTOR_SCENARIOS[0].events[0];
    const xs = new Set<number>();
    stepUntil(() => {
      for (const ring of TelegraphBuffer.rings) xs.add(ring.x);
      return h.hostiles().length === first.count;
    }, 20);
    const line = [...xs].sort((a, b) => a - b);
    const gaps = line.slice(1).map((x, i) => x - line[i]);
    expect(line).toHaveLength(first.count);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01);
    expect(spawnX()).toHaveLength(first.count);
  });

  it('never lets waves pile up past the crowd limit', () => {
    h.start();
    h.qa.jumpScenario('MELTDOWN', true);
    let peak = 0;
    for (let i = 0; i < 40 / TICK; i++) {
      h.qa.stepSim(TICK);
      peak = Math.max(peak, h.hostiles().filter((e) => e.variant !== 'mitosis_shard').length);
    }
    expect(peak).toBeGreaterThan(6);
    expect(peak).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);
  });

  it('keeps boss rings and the laser from landing together', () => {
    h.start();
    h.qa.jumpScenario('BOSS_OVERLORD', true);
    h.qa.setBossPhase(2);
    const orbs = () => [...h.engine.registry.getByTag(Tag.PROJECTILE)].filter((p) => p.active && p.hasTag(Tag.ENEMY)).length;
    let rings = 0;
    let before = orbs();
    for (let i = 0; i < 20 / TICK; i++) {
      h.qa.stepSim(TICK);
      const now = orbs();
      if (now - before >= 12) {
        rings++;
        expect(TelegraphBuffer.beams.some((b) => b.phase !== 'locking')).toBe(false);
      }
      before = now;
    }
    expect(rings).toBeGreaterThan(3);
  });
});
