import { IGameSystem, IGameEventService, IAudioService, IPanelSystem } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { PLAYER_CONFIG } from '@/engine/config/PlayerConfig';
import { ServiceLocator } from '@/engine/services/ServiceLocator';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { IdentityData } from '@/engine/ecs/components/IdentityData';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { PlayerMovementSystem } from './PlayerMovementSystem';

/**
 * Owns the player's vitals: HP, post-hit invulnerability, death and reboot.
 *
 * Damage contract: every hostile damage source routes through PLAYER_HIT -> damagePlayer().
 * Emitters should call HealthSystem.isPlayerShielded() first so that hits absorbed by
 * i-frames don't trigger hit reactions (combo reset, hitstop, screen flash).
 */
export class HealthSystem implements IGameSystem {
  private static active: HealthSystem | null = null;

  public playerHealth: number = PLAYER_CONFIG.maxHealth;
  public maxPlayerHealth: number = PLAYER_CONFIG.maxHealth;
  public playerRebootProgress: number = 0;
  public isGameOver: boolean = false;
  /** Seconds of post-hit invulnerability remaining. */
  public hitInvulnTimer: number = 0;

  private unsubs: (() => void)[] = [];
  private godMode: boolean = false;

  constructor(
    private events: IGameEventService,
    private audio: IAudioService,
    private panelSystem: IPanelSystem
  ) {
    HealthSystem.active = this;
    this.reset();

    this.unsubs.push(this.events.subscribe(GameEvents.PLAYER_REBOOT_TICK, (p) => this.tickReboot(p.amount)));
    this.unsubs.push(this.events.subscribe(GameEvents.PLAYER_REBOOT_DECAY, (p) => this.decayReboot(p.amount)));
    this.unsubs.push(this.events.subscribe(GameEvents.PLAYER_HIT, (p) => {
        this.damagePlayer(p.damage);
    }));
    this.unsubs.push(this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
        this.godMode = p.debugFlags.godMode;
    }));
  }

  /** True while the living player cannot be damaged (post-hit i-frames or dash i-frames). */
  public static isPlayerShielded(): boolean {
    const sys = HealthSystem.active;
    if (sys && sys.playerHealth > 0 && sys.hitInvulnTimer > 0) return true;
    return PlayerMovementSystem.isPlayerInvulnerable();
  }

  public static isPlayerAlive(): boolean {
    const sys = HealthSystem.active;
    if (!sys) return true;
    return sys.playerHealth > 0 && !sys.isGameOver;
  }

  update(delta: number, _time: number): void {
    if (this.hitInvulnTimer > 0) {
      this.hitInvulnTimer = Math.max(0, this.hitInvulnTimer - delta);
    }

    if (this.isGameOver) return;

    if (this.panelSystem.systemIntegrity <= 0) {
        this.isGameOver = true;
        this.events.emit(GameEvents.GAME_OVER, { score: 0 });
        this.events.emit(GameEvents.TRAUMA_ADDED, { amount: 1.0 });
    }
  }

  public damagePlayer(amount: number) {
    if (this.isGameOver) return;
    if (this.godMode) return;
    if (!(amount > 0)) return;

    if (this.playerHealth > 0) {
        // Post-hit i-frames swallow overlapping hits (contact + bullet + beam in the same window)
        if (this.hitInvulnTimer > 0) return;

        this.playerHealth = Math.max(0, this.playerHealth - amount);

        if (this.playerHealth <= 0) {
            this.playerHealth = 0;
            this.hitInvulnTimer = 0;
            this.playerRebootProgress = 0;
            this.audio.playSound('fx_player_death');
            const pos = this.getPlayerPosition();
            this.events.emit(GameEvents.PLAYER_DIED, { x: pos.x, y: pos.y });
        } else if (amount >= 1) {
            // Chip damage (e.g. a driller grazing the hull) doesn't grant i-frames
            this.hitInvulnTimer = PLAYER_CONFIG.hitInvulnSeconds;
        }
    } else {
        // Signal lost: hits while dead disrupt the IDENTITY_CORE reboot
        this.playerRebootProgress = Math.max(0, this.playerRebootProgress - (amount * 2));
    }
  }

  public healPlayer(amount: number) {
    // Healing never resurrects; revival goes exclusively through the reboot mechanic
    if (this.playerHealth <= 0) return;
    this.playerHealth = Math.min(this.maxPlayerHealth, this.playerHealth + amount);
  }

  public tickReboot(amount: number) {
    if (this.playerHealth > 0) return;
    this.playerRebootProgress = Math.max(0, Math.min(100, this.playerRebootProgress + amount));

    if (this.playerRebootProgress >= 100) {
        // Player revives at 40% health to maintain tension, with a short grace window
        this.playerHealth = Math.max(1, Math.round(this.maxPlayerHealth * PLAYER_CONFIG.reviveHealthFraction));
        this.playerRebootProgress = 0;
        this.hitInvulnTimer = PLAYER_CONFIG.reviveInvulnSeconds;
        this.audio.playSound('fx_reboot_success');
        this.events.emit(GameEvents.PLAYER_REVIVED, { health: this.playerHealth });
    }
  }

  public decayReboot(amount: number) {
      if (this.playerHealth > 0) return;
      this.playerRebootProgress = Math.max(0, this.playerRebootProgress - amount);
  }

  /** Full restore: max HP, no reboot progress, no lingering i-frames, game not over. */
  public reset() {
      this.playerHealth = this.maxPlayerHealth;
      this.playerRebootProgress = 0;
      this.hitInvulnTimer = 0;
      this.isGameOver = false;
  }

  private getPlayerPosition(): { x: number; y: number } {
    try {
      const registry = ServiceLocator.getRegistry();
      for (const p of registry.getByTag(Tag.PLAYER)) {
        if (!p.active) continue;
        const id = p.getComponent<IdentityData>(ComponentType.Identity);
        if (id?.variant !== 'PLAYER') continue;
        const t = p.getComponent<TransformData>(ComponentType.Transform);
        if (t) return { x: t.x, y: t.y };
      }
    } catch {}
    return { x: 0, y: 0 };
  }

  teardown(): void {
      this.unsubs.forEach(u => u());
      this.unsubs = [];
      if (HealthSystem.active === this) HealthSystem.active = null;
  }
}
