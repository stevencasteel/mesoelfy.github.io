import { IGameSystem, IInteractionSystem, IPanelSystem } from '@/engine/interfaces';
import { GAMEPLAY_CONFIG } from '@/engine/config/GameplayConfig';

const { DECAY_INTERVAL, DECAY_AMOUNT } = GAMEPLAY_CONFIG.STRUCTURE;

/** A half-finished reboot slips back once you leave the window. It never works against you while you hold it. */
export class StructureSystem implements IGameSystem {
  private decayTimer = 0;

  constructor(
    private panelSystem: IPanelSystem,
    private interaction: IInteractionSystem
  ) {}

  update(delta: number, _time: number): void {
    this.decayTimer += delta;
    if (this.decayTimer < DECAY_INTERVAL) return;
    this.decayTimer = 0;
    for (const p of this.panelSystem.getAllPanels()) {
      if (p.isDestroyed && p.health > 0 && p.id !== this.interaction.hoveringPanelId) {
        this.panelSystem.decayPanel(p.id, DECAY_AMOUNT);
      }
    }
  }

  teardown(): void {}
}
