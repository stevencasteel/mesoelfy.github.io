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

export interface AIContext {
  delta: number;
  time: number;
  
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
  emitEvent: <T extends GameEvents>(ev: T, payload: GameEventPayloads[T]) => void;
  
  config: typeof ConfigService;
}

export interface EnemyLogic {
  update(entity: Entity, ctx: AIContext): void;
}
