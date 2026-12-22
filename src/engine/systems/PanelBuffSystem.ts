import {
  IGameSystem,
  IGameEventService,
  IPanelSystem,
  IPlayerMutator,
  IEntityRegistry,
} from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameStream, StreamKey } from '@/engine/state/GameStream';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { AIStateData } from '@/engine/ecs/components/AIStateData';
import { HealthData } from '@/engine/ecs/components/HealthData';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { HealthSystem } from './HealthSystem';
import { PALETTE } from '@/engine/config/Palette';

/**
 * Colour grammar (Round 4): overclock = bright green-white (beneficial family), never gold.
 * Used for every overclock / hijack-purge payoff this system emits.
 */
export const OVERCLOCK_COLOR: string = PALETTE.OVERCLOCK.GREEN_WHITE;

export interface PanelBuffMeta {
  id: PanelId;
  /**
   * Online passive, shown as "BUFF <tag>". Always phrased as an unambiguous gain (no bare minus
   * signs: "DASH-25%" read as a debuff when it meant a 25% shorter dash cooldown).
   */
  passiveTag: string;
  overclockLabel: string;
  accentColor: string;
}

export const PANEL_BUFF_META: Record<PanelId, PanelBuffMeta> = {
  [PanelId.IDENTITY]: {
    id: PanelId.IDENTITY,
    passiveTag: 'FASTER DASH',
    overclockLabel: '+4 HP SHIELD',
    accentColor: OVERCLOCK_COLOR,
  },
  [PanelId.SOCIAL]: {
    id: PanelId.SOCIAL,
    passiveTag: 'SEEKER RANGE',
    overclockLabel: 'GHOST DAEMON',
    accentColor: OVERCLOCK_COLOR,
  },
  [PanelId.FEED]: {
    id: PanelId.FEED,
    passiveTag: 'LONGER COMBOS',
    overclockLabel: '+20% OVERDRIVE',
    accentColor: OVERCLOCK_COLOR,
  },
  [PanelId.ART]: {
    id: PanelId.ART,
    passiveTag: 'FIRE RATE',
    overclockLabel: 'PIERCING 6S',
    accentColor: OVERCLOCK_COLOR,
  },
  [PanelId.VIDEO]: {
    id: PanelId.VIDEO,
    passiveTag: 'SCORE +25%',
    overclockLabel: '+1 BARREL 6S',
    accentColor: OVERCLOCK_COLOR,
  },
};

const ALL_PANELS: PanelId[] = [
  PanelId.IDENTITY,
  PanelId.SOCIAL,
  PanelId.FEED,
  PanelId.ART,
  PanelId.VIDEO,
];

const OVERCLOCK_DURATION = 6.0;
/**
 * Per-panel re-arm time, measured from activation (6s surge + 8s recharge). Long enough that one
 * panel can't chain surges back to back, so each overclock reads as a distinct event in the feed.
 */
const OVERCLOCK_COOLDOWN = 14.0;
const FULL_HEALTH_THRESHOLD = 96.0;

const healthKey = (id: PanelId): StreamKey =>
  `PANEL_HEALTH_${id.toUpperCase()}` as StreamKey;
const deadKey = (id: PanelId): StreamKey =>
  `PANEL_DEAD_${id.toUpperCase()}` as StreamKey;
const hijackKey = (id: PanelId): StreamKey =>
  `PANEL_HIJACKED_${id.toUpperCase()}` as StreamKey;
const overclockKey = (id: PanelId): StreamKey =>
  `PANEL_OVERCLOCK_${id.toUpperCase()}` as StreamKey;

export class PanelBuffSystem implements IGameSystem {
  private overclockTimers = new Map<PanelId, number>();
  private cooldownTimers = new Map<PanelId, number>();
  private damagedPanels = new Set<PanelId>();
  private unsubs: (() => void)[] = [];

  constructor(
    private events: IGameEventService,
    private panelSystem: IPanelSystem,
    private playerMutator: IPlayerMutator,
    private registry: IEntityRegistry
  ) {
    this.unsubs.push(
      this.events.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
        this.damagedPanels.add(p.id);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PANEL_DESTROYED, (p) => {
        this.damagedPanels.add(p.id);
        this.clearOverclock(p.id);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PANEL_HIJACKED, (p) => {
        this.clearOverclock(p.id);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PANEL_HEALED, (p) => {
        this.handlePanelRecovery(p.id);
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.PANEL_RESTORED, (p) => {
        const isDead = GameStream.get(deadKey(p.id)) === 1;
        const hp = GameStream.get(healthKey(p.id));
        if (!isDead && hp >= FULL_HEALTH_THRESHOLD) {
          this.tryTriggerOverclock(p.id);
        } else {
          this.damagedPanels.add(p.id);
        }
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GAME_START, () => {
        this.reset();
      })
    );

    this.unsubs.push(
      this.events.subscribe(GameEvents.GAME_OVER, () => {
        this.reset();
      })
    );
  }

  public update(delta: number, _time: number): void {
    for (const id of ALL_PANELS) {
      const isDead = GameStream.get(deadKey(id)) === 1;
      const isHijacked = GameStream.get(hijackKey(id)) > 0;
      const hp = GameStream.get(healthKey(id));

      if (!isDead && hp < FULL_HEALTH_THRESHOLD) {
        this.damagedPanels.add(id);
      }

      if (isDead || isHijacked) {
        if (this.overclockTimers.has(id)) {
          this.clearOverclock(id);
        }
      }

      const cd = this.cooldownTimers.get(id);
      if (cd !== undefined) {
        const nextCd = cd - delta;
        if (nextCd <= 0) {
          this.cooldownTimers.delete(id);
        } else {
          this.cooldownTimers.set(id, nextCd);
        }
      }

      const oc = this.overclockTimers.get(id);
      if (oc !== undefined) {
        const nextOc = oc - delta;
        if (nextOc <= 0) {
          this.clearOverclock(id);
        } else {
          this.overclockTimers.set(id, nextOc);
        }
      }
    }
  }

  public isPanelOnline(id: PanelId): boolean {
    const isDead = GameStream.get(deadKey(id)) === 1;
    const isHijacked = GameStream.get(hijackKey(id)) > 0;
    const hp = GameStream.get(healthKey(id));
    return !isDead && !isHijacked && hp > 0;
  }

  public isPanelOverclocked(id: PanelId): boolean {
    return (this.overclockTimers.get(id) ?? 0) > 0;
  }

  public getOverclockRemaining(id: PanelId): number {
    return this.overclockTimers.get(id) ?? 0;
  }

  public getDashCooldownMultiplier(): number {
    return this.isPanelOnline(PanelId.IDENTITY) ? 0.75 : 1.0;
  }

  public getHomingBonusMultiplier(): number {
    return this.isPanelOnline(PanelId.SOCIAL) ? 1.25 : 1.0;
  }

  public getXpMultiplier(): number {
    return this.isPanelOnline(PanelId.FEED) ? 1.25 : 1.0;
  }

  public getSpitterBonusMultiplier(): number {
    return this.isPanelOnline(PanelId.ART) ? 1.2 : 1.0;
  }

  public getScoreMultiplier(): number {
    return this.isPanelOnline(PanelId.VIDEO) ? 1.25 : 1.0;
  }

  public forceOverclock(id: PanelId): void {
    this.activateOverclock(id);
  }

  /**
   * Ends every active overclock and forgets damage history. `keepCooldowns` preserves each panel's
   * re-arm timer (arena restores repair panels; they don't recharge the overclock reactors).
   */
  public reset(keepCooldowns = false): void {
    this.overclockTimers.clear();
    if (!keepCooldowns) this.cooldownTimers.clear();
    this.damagedPanels.clear();
    for (const id of ALL_PANELS) {
      GameStream.set(overclockKey(id), 0);
    }
  }

  /**
   * Sector climax: sever every hijack (leeches fried, PANEL_PURGED per hijacked panel) and clear
   * the damage history so the silent full repair that follows can't chain-trigger overclocks.
   */
  public purgeAllHijacks(): void {
    for (const id of ALL_PANELS) this.purgeHijack(id);
    this.damagedPanels.clear();
  }

  public teardown(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.reset();
  }

  private handlePanelRecovery(id: PanelId): void {
    const isDead = GameStream.get(deadKey(id)) === 1;
    if (isDead) {
      this.damagedPanels.add(id);
      return;
    }

    const hp = GameStream.get(healthKey(id));
    if (hp < FULL_HEALTH_THRESHOLD) {
      this.damagedPanels.add(id);
      return;
    }

    if (this.damagedPanels.has(id)) {
      this.tryTriggerOverclock(id);
    }
  }

  private tryTriggerOverclock(id: PanelId): void {
    if (GameStream.get(hijackKey(id)) > 0) return;
    if (GameStream.get(deadKey(id)) === 1) return;
    if ((this.cooldownTimers.get(id) ?? 0) > 0) return;

    this.activateOverclock(id);
  }

  private activateOverclock(id: PanelId): void {
    // An overclock surge is a full purge: it severs any hijack on this panel and fries the leech,
    // so the panel's state is never "overclocked" and "hijacked" at the same time.
    this.purgeHijack(id);

    this.damagedPanels.delete(id);
    this.overclockTimers.set(id, OVERCLOCK_DURATION);
    this.cooldownTimers.set(id, OVERCLOCK_COOLDOWN);
    GameStream.set(overclockKey(id), 1);

    const meta = PANEL_BUFF_META[id];
    const rect = this.panelSystem.getPanelRect(id);
    const originX = rect?.x ?? 0;
    const originY = rect?.y ?? 0;

    this.events.emit(GameEvents.PANEL_OVERCLOCKED, {
      id,
      duration: OVERCLOCK_DURATION,
      buffLabel: meta.overclockLabel,
    });

    this.events.emit(GameEvents.SHOCKWAVE, {
      x: originX,
      y: originY,
      radius: 14,
      color: OVERCLOCK_COLOR,
      intensity: 0.95,
    });

    this.events.emit(GameEvents.PLAY_SOUND, {
      key: 'fx_level_up',
      x: originX,
    });

    this.executeOverclockPayoff(id, originX, originY);
  }

  private executeOverclockPayoff(
    id: PanelId,
    panelX: number,
    panelY: number
  ): void {
    switch (id) {
      case PanelId.IDENTITY: {
        if (HealthSystem.isPlayerAlive()) {
          this.playerMutator.healPlayer(4);
        } else {
          // Signal lost: the surge jump-starts half of the IDENTITY_CORE reboot instead
          this.playerMutator.tickReboot(50);
        }
        const playerPos = this.getPlayerPosition();
        const fxX = playerPos?.x ?? panelX;
        const fxY = playerPos?.y ?? panelY;
        this.events.emit(GameEvents.SPAWN_FX, {
          type: 'REBOOT_HEAL',
          x: fxX,
          y: fxY,
          angle: 0,
        });
        this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 0.15 });
        break;
      }
      case PanelId.SOCIAL: {
        this.events.emit(GameEvents.SPAWN_DAEMON, {
          temporary: true,
          duration: OVERCLOCK_DURATION,
        });
        break;
      }
      case PanelId.FEED: {
        const current = GameStream.get('OVERDRIVE');
        GameStream.set('OVERDRIVE', Math.min(100, current + 20));
        break;
      }
      case PanelId.ART: {
        // 6s PIERCING is driven via PANEL_OVERCLOCK_ART stream
        break;
      }
      case PanelId.VIDEO: {
        // 6s +1 BARREL (min twin) is driven via PANEL_OVERCLOCK_VIDEO stream (WeaponSystem)
        break;
      }
    }
  }

  private purgeHijack(id: PanelId): void {
    const wasHijacked = GameStream.get(hijackKey(id)) > 0;

    for (const entity of this.registry.getByTag(Tag.ENEMY)) {
      if (!entity.active) continue;
      const identity = entity.getComponent<IdentityData>(ComponentType.Identity);
      if (identity?.variant !== EnemyTypes.LEECH) continue;
      const ai = entity.getComponent<AIStateData>(ComponentType.State);
      if (!ai || ai.data.hijackedPanelId !== id) continue;

      // Sever the latch and short-circuit the leech: LifeCycleSystem resolves the kill this tick
      // (ENEMY_DESTROYED -> score/XP/death FX); the stun keeps it from re-latching meanwhile.
      ai.data.hijackedPanelId = undefined;
      ai.current = AI_STATE.ACTIVE;
      ai.data.stunTimer = Math.max(ai.data.stunTimer ?? 0, 1.0);
      const hp = entity.getComponent<HealthData>(ComponentType.Health);
      if (hp) hp.current = 0;

      const t = entity.getComponent<TransformData>(ComponentType.Transform);
      if (t) {
        this.events.emit(GameEvents.SHOCKWAVE, {
          x: t.x,
          y: t.y,
          radius: 4.5,
          color: OVERCLOCK_COLOR,
          intensity: 0.9,
        });
      }
    }

    if (wasHijacked) {
      GameStream.set(hijackKey(id), 0);
      this.events.emit(GameEvents.PANEL_PURGED, { id });
    }
  }

  private clearOverclock(id: PanelId): void {
    this.overclockTimers.delete(id);
    GameStream.set(overclockKey(id), 0);
  }

  private getPlayerPosition(): { x: number; y: number } | null {
    for (const entity of this.registry.getByTag(Tag.PLAYER)) {
      const identity = entity.getComponent<IdentityData>(
        ComponentType.Identity
      );
      if (identity && identity.variant === 'PLAYER') {
        const t = entity.getComponent<TransformData>(ComponentType.Transform);
        if (t) return { x: t.x, y: t.y };
      }
    }
    return null;
  }
}
