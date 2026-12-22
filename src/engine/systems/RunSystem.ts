import { IGameSystem, IEntityRegistry, IGameEventService, IPanelSystem } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { GameStream } from '@/engine/state/GameStream';
import { useGameStore } from '@/engine/state/game/useGameStore';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { TelegraphBuffer } from '@/engine/graphics/TelegraphBuffer';
import { clearAllProjectileMeta } from '@/engine/handlers/combat/CombatHandlers';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { resetRunModifiers } from '@/engine/run/runModifiers';
import { applyUpgradeModifiers, UpgradeId } from '@/engine/run/upgrades';
import type { WaveSystem } from './WaveSystem';
import type { HealthSystem } from './HealthSystem';
import type { PlayerMovementSystem } from './PlayerMovementSystem';
import type { PlayerAbilitySystem } from './PlayerAbilitySystem';
import type { PanelBuffSystem } from './PanelBuffSystem';

const SHIP_LOSS_WINDOW_DAMAGE = 10;
/** Online windows get this much back between waves; offline ones are yours to restore. */
const BETWEEN_WAVE_PATCH = 30;

/**
 * Engine side of the run lifecycle. RUN_START / RUN_STOP go through one reset path so nothing from
 * a previous run can leak into the next; RUN_NEXT_WAVE applies the chosen upgrade and advances.
 */
export class RunSystem implements IGameSystem {
  private unsubs: (() => void)[] = [];
  private seconds = 0;

  constructor(
    private registry: IEntityRegistry,
    private events: IGameEventService
  ) {
    this.unsubs.push(
      this.events.subscribe(GameEvents.RUN_START, () => this.start()),
      this.events.subscribe(GameEvents.RUN_STOP, () => this.halt()),
      this.events.subscribe(GameEvents.RUN_NEXT_WAVE, (p) => this.advance(p.upgrade as UpgradeId)),
      this.events.subscribe(GameEvents.PLAYER_DIED, () => this.shockWindows())
    );
  }

  update(delta: number): void {
    const waves = this.get<WaveSystem>('WaveSystem');
    const state = waves?.getState();
    if (state === 'active' || state === 'clearing') {
      this.seconds += delta;
      GameStream.set('RUN_TIME', this.seconds);
    }
  }

  /** Losing the ship has a price, so dying is never free (the reboot itself is automatic). */
  private shockWindows(): void {
    const panels = this.get<IPanelSystem & IGameSystem>('PanelRegistrySystem');
    if (!panels) return;
    for (const p of panels.getAllPanels()) {
      if (!p.isDestroyed) panels.damagePanel(p.id, SHIP_LOSS_WINDOW_DAMAGE);
    }
  }

  private start(): void {
    this.reset();
    GameStream.set('RUN_ACTIVE', 1);
    this.get<WaveSystem>('WaveSystem')?.startRun();
  }

  private halt(): void {
    this.reset();
    GameStream.set('RUN_ACTIVE', 0);
  }

  private advance(upgrade: UpgradeId): void {
    this.applyUpgrade(upgrade);
    const panels = this.get<IPanelSystem & IGameSystem>('PanelRegistrySystem');
    for (const p of panels?.getAllPanels() ?? []) if (!p.isDestroyed) panels?.healPanel(p.id, BETWEEN_WAVE_PATCH);
    this.get<WaveSystem>('WaveSystem')?.nextWave();
  }

  /** Wipes the arena and every piece of run state. */
  public reset(): void {
    this.seconds = 0;
    GameStream.set('RUN_TIME', 0);
    resetRunModifiers();
    this.get<WaveSystem>('WaveSystem')?.stop();
    this.get<PlayerAbilitySystem>('PlayerAbilitySystem')?.resetAbilities();

    const doomed: number[] = [];
    for (const e of this.registry.getByTag(Tag.ENEMY)) if (e.active) doomed.push(e.id as number);
    for (const e of this.registry.getByTag(Tag.PROJECTILE)) if (e.active) doomed.push(e.id as number);
    // Wingmen and surge ghosts belong to the run that spawned them
    for (const e of this.registry.getByTag(Tag.PLAYER)) {
      if (e.active && e.getComponent<IdentityData>(ComponentType.Identity)?.variant === EnemyTypes.DAEMON) {
        doomed.push(e.id as number);
      }
    }
    for (const id of doomed) this.registry.destroyEntity(id);
    clearAllProjectileMeta();
    TelegraphBuffer.clearAll();

    // Stores first (panels, weapons), then every system that resets itself on GAME_START
    useGameStore.getState().startGame();
    this.events.emit(GameEvents.GAME_START, null);
    this.get<PanelBuffSystem>('PanelBuffSystem')?.reset(true);
    const health = this.get<HealthSystem>('HealthSystem');
    health?.reset();
    if (health) GameStream.set('PLAYER_HEALTH', health.playerHealth);
    this.get<PlayerMovementSystem>('PlayerMovementSystem')?.reset();
    this.get<IPanelSystem & IGameSystem>('PanelRegistrySystem')?.refreshAll();
    GameStream.set('SCORE', 0);
  }

  private applyUpgrade(id: UpgradeId): void {
    applyUpgradeModifiers(id);
    switch (id) {
      case 'HEAVY':
        useGameStore.setState((s) => ({
          spitter: { ...s.spitter, damageLevel: s.spitter.damageLevel + 1, girthLevel: s.spitter.girthLevel + 1 },
        }));
        break;
      case 'SEEKER':
        useGameStore.setState((s) => ({ sniffer: { ...s.sniffer, capacityLevel: s.sniffer.capacityLevel + 1 } }));
        break;
      case 'WINGMAN':
        useGameStore.setState((s) => ({ daemonCount: s.daemonCount + 1 }));
        this.events.emit(GameEvents.UPGRADE_SELECTED, { option: 'DAEMON_ORBITAL' });
        break;
      case 'HULL': {
        const health = this.get<HealthSystem>('HealthSystem');
        if (health) {
          health.maxPlayerHealth += 6;
          health.restoreHull();
          GameStream.set('PLAYER_MAX_HEALTH', health.maxPlayerHealth);
          GameStream.set('PLAYER_HEALTH', health.playerHealth);
        }
        break;
      }
      case 'RESTORE':
        this.get<PanelBuffSystem>('PanelBuffSystem')?.purgeAllHijacks();
        useGameStore.getState().repairAllPanels();
        this.events.emit(GameEvents.PANELS_RESET, { reason: 'ARENA_RESTORED', restored: [] });
        break;
      default:
        break;
    }
  }

  private get<T>(name: string): T | null {
    try {
      return ServiceLocator.getSystem<T & IGameSystem>(name) as T;
    } catch {
      return null;
    }
  }

  teardown(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
