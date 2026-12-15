import { Entity } from '@/engine/ecs/Entity';
import { ConfigService } from '@/engine/services/ConfigService';
import { WorldRect } from '@/engine/math/ViewportHelper';
import { AudioKey, VFXKey } from '@/engine/config/AssetKeys';
import { PanelId } from '@/engine/config/PanelConfig';
import { DamageOptions } from '@/engine/interfaces';
import { EnemyType, ArchetypeID } from '@/engine/config/Identifiers';
import { GameEvents, GameEventPayloads } from '@/engine/signals/GameEvents';

export interface PanelRectInfo extends WorldRect {
  health?: number;
  isDestroyed?: boolean;
}

/** Distance hostile chasers hold from the ship while the mercy window is open. */
export const THREAT_STANDOFF_RADIUS = 4.8;

export interface AIContext {
  delta: number;
  time: number;
  /**
   * Seconds left in the post-hit mercy window (0 = closed). While it is open, chasers peel off
   * and circle the ship at THREAT_STANDOFF_RADIUS and ranged attackers don't START new attacks
   * (shots already in flight / charging still land). The Overlord ignores it.
   */
  mercy: number;
  
  spawnProjectile: (
      x: number, y: number, 
      vx: number, vy: number, 
      damage?: number, 
      configId?: string, 
      ownerId?: number
  ) => Entity;

  spawnFX: (type: VFXKey, x: number, y: number, angle?: number) => void;
  spawnParticle: (x: number, y: number, color: string, vx: number, vy: number, life: number, size?: number, shape?: number) => void;
  
  playSound: (key: AudioKey, x?: number) => void;
  damagePanel: (id: PanelId, amount: number, options?: DamageOptions) => void;
  
  getPanelRect: (id: PanelId) => WorldRect | undefined;
  getAllPanelRects: () => PanelRectInfo[];
  getPanelStress: (id: PanelId) => number;
  getUpgradeLevel: (key: string) => number;
  getEntity: (id: number) => Entity | undefined;

  getAllEnemies: () => Entity[];
  getPlayerPos: () => { x: number; y: number } | null;
  damagePlayer: (dmg: number) => void;
  spawnEnemy: (type: EnemyType | ArchetypeID, x: number, y: number) => Entity;
  /**
   * Telegraphed arrival: a warning ring sits on (x, y) for >= 0.7s before the enemy materializes
   * (same stage-director pipeline as scenario waves). Use for every AI-summoned escort / add.
   */
  spawnEnemyTelegraphed: (type: EnemyType | ArchetypeID, x: number, y: number) => void;
  emitEvent: <T extends GameEvents>(ev: T, payload: GameEventPayloads[T]) => void;
  
  config: typeof ConfigService;
}

export interface EnemyLogic {
  update(entity: Entity, ctx: AIContext): void;
}
