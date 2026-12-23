import { IPanelSystem, IGameEventService, IAudioService, IEntityRegistry, DamageOptions, PanelInfo } from '@/engine/interfaces';
import { GameEvents } from '@/engine/signals/GameEvents';
import { WorldRect, ViewportHelper } from '@/engine/math/ViewportHelper';
import { Entity } from '@/engine/ecs/Entity';
import { Tag } from '@/engine/ecs/types';
import { ComponentRegistry } from '@/engine/ecs/ComponentRegistry';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { CollisionLayers } from '@/engine/config/PhysicsConfig';
import { TransformData } from '@/engine/ecs/components/TransformData';
import { ColliderData } from '@/engine/ecs/components/ColliderData';
import { PanelId } from '@/engine/config/PanelConfig';
import { GameStream } from '@/engine/state/GameStream';
import { PANEL_KEYS } from '@/engine/state/panelKeys';
import { runModifiers } from '@/engine/run/runModifiers';

export class PanelRegistrySystem implements IPanelSystem {
  private entityMap = new Map<string, Entity>();
  private observer: ResizeObserver | null = null;
  private elements = new Map<string, HTMLElement>();
  private rectCache = new Map<PanelId, WorldRect>();
  private panels: PanelInfo[] = [];
  private stressMap = new Map<PanelId, number>();
  
  private unsubs: (() => void)[] = [];
  private panelGodMode = false;

  public get systemIntegrity() {
      return GameStream.get('SYSTEM_INTEGRITY');
  }

  constructor(
    private events: IGameEventService,
    private audio: IAudioService,
    private registry: IEntityRegistry
  ) {
    if (typeof window !== 'undefined') {
        this.observer = new ResizeObserver((entries) => {
            for (const entry of entries) {
                for (const [id, el] of this.elements) {
                    if (el === entry.target) {
                        this.syncEntity(id as PanelId);
                        break;
                    }
                }
            }
        });
    }

    this.unsubs.push(this.events.subscribe(GameEvents.GLOBAL_STATE_SYNC, (p) => {
        this.panelGodMode = p.debugFlags.panelGodMode;
    }));

    // Only apply physical shake stress on damage. Health state is now handled by GameStream!
    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_DAMAGED, (p) => {
        const current = this.stressMap.get(p.id) || 0;
        this.stressMap.set(p.id, Math.min(4.0, current + 0.4));
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.ZEN_MODE_ENABLED, () => {
        this.destroyAll();
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.GAME_START, () => {
        this.reset();
    }));

    this.unsubs.push(this.events.subscribe(GameEvents.PANEL_PURGED, (p) => {
        GameStream.set(PANEL_KEYS[p.id].hijacked, 0);
    }));
  }

  update(delta: number, _time: number): void {
      const decayFactor = Math.pow(0.9, delta * 60);
      for (const [id, stress] of this.stressMap) {
          const el = this.elements.get(id as string);
          if (stress > 0.01) {
              const newStress = stress * decayFactor;
              this.stressMap.set(id, newStress);

              if (el) {
                  const shake = newStress * 2.0; 
                  const jx = (Math.random() - 0.5) * shake;
                  const jy = (Math.random() - 0.5) * shake;
                  el.style.transform = `translate3d(${jx.toFixed(1)}px, ${jy.toFixed(1)}px, 0)`;
              }
          } else {
              if (stress !== 0) this.stressMap.set(id, 0);
              if (el && el.style.transform !== '') el.style.transform = '';
          }
      }
  }

  public getPanelStress(id: PanelId): number { return this.stressMap.get(id) || 0; }

  public reset(): void {
      this.stressMap.clear();
      for (const el of this.elements.values()) {
          if (el.style.transform !== '') el.style.transform = '';
      }
      for (const id of Object.values(PanelId)) {
          GameStream.set(PANEL_KEYS[id].hijacked, 0);
          GameStream.set(PANEL_KEYS[id].overclock, 0);
      }
  }

  teardown(): void {
      this.reset();
      this.unsubs.forEach(u => u());
      this.unsubs = [];
      this.observer?.disconnect();
      this.entityMap.clear();
      this.elements.clear();
      this.rectCache.clear();
      this.panels = [];
      this.stressMap.clear();
  }

  public register(id: PanelId, element: HTMLElement) {
      this.elements.set(id, element);
      this.events.emit(GameEvents.CMD_REGISTER_PANEL, { id, element });
      this.observer?.observe(element);
      
      const entity = this.registry.createEntity();
      entity.addTag(Tag.OBSTACLE); 
      entity.addComponent(ComponentRegistry.create(ComponentType.Transform));
      entity.addComponent(ComponentRegistry.create(ComponentType.Identity, { variant: id })); 
      entity.addComponent(ComponentRegistry.create(ComponentType.Collider, { shape: 'BOX', layer: CollisionLayers.PANEL, mask: 0 }));

      this.entityMap.set(id, entity);
      this.registry.updateCache(entity);
      this.syncEntity(id);
  }

  public unregister(id: PanelId) {
      const el = this.elements.get(id);
      if (el) this.observer?.unobserve(el);
      this.elements.delete(id);
      this.rectCache.delete(id);
      this.rebuildPanels();
      this.stressMap.delete(id);
      
      this.events.emit(GameEvents.CMD_UNREGISTER_PANEL, { id });

      const entity = this.entityMap.get(id);
      if (entity) {
          this.registry.destroyEntity(entity.id as number);
          this.entityMap.delete(id);
      }
  }

  private syncEntity(id: PanelId, rect?: DOMRect) {
      const entity = this.entityMap.get(id);
      const el = this.elements.get(id);
      if (!el) return;

      const fullRect = rect ?? el.getBoundingClientRect();
      const worldRect = ViewportHelper.domToWorld(id, fullRect);
      this.rectCache.set(id, worldRect);
      this.rebuildPanels();

      if (entity) {
          const transform = entity.getComponent<TransformData>(ComponentType.Transform);
          const collider = entity.getComponent<ColliderData>(ComponentType.Collider);

          if (transform && collider) {
              transform.x = worldRect.x;
              transform.y = worldRect.y;
              collider.width = worldRect.width;
              collider.height = worldRect.height;
          }
      }
  }

  private rebuildPanels() {
      this.panels = Array.from(this.rectCache, ([id, rect]) => ({ ...rect, id, health: 0, isDestroyed: false }));
  }

  public refreshAll() { 
      for (const id of this.elements.keys()) this.syncEntity(id as PanelId);
  }
  
  public refreshSingle(id: PanelId) { 
      if (this.elements.has(id)) this.syncEntity(id);
  }

  public damagePanel(id: PanelId, amount: number, options?: DamageOptions) {
      if (this.panelGodMode) return;
      this.events.emit(GameEvents.CMD_DAMAGE_PANEL, { id, amount: amount * runModifiers.panelDamageMult, options });
  }

  public healPanel(id: PanelId, amount: number, sourceX?: number) {
      this.events.emit(GameEvents.CMD_HEAL_PANEL, { id, amount, sourceX });
  }
  
  public decayPanel(id: PanelId, amount: number) {
      this.events.emit(GameEvents.CMD_DECAY_PANEL, { id, amount });
  }

  public destroyAll() { 
      for (const id of Object.values(PanelId)) {
          GameStream.set(PANEL_KEYS[id].hijacked, 0);
          GameStream.set(PANEL_KEYS[id].overclock, 0);
      }
      this.events.emit(GameEvents.CMD_DESTROY_ALL_PANELS, null);
  }

  public getPanelRect(id: PanelId): WorldRect | undefined { return this.rectCache.get(id); }

  public getPanelState(id: PanelId) {
      return {
          health: GameStream.get(PANEL_KEYS[id].health),
          isDestroyed: GameStream.get(PANEL_KEYS[id].dead) === 1
      };
  }

  /**
   * Every window's rect and current health. AI and targeting ask several times per tick, so the
   * same objects are refreshed in place: read them now, never keep them for a later frame.
   */
  public getAllPanels(): readonly PanelInfo[] {
      for (const panel of this.panels) {
          panel.health = GameStream.get(PANEL_KEYS[panel.id].health);
          panel.isDestroyed = GameStream.get(PANEL_KEYS[panel.id].dead) === 1;
      }
      return this.panels;
  }

  public getPanelAt(x: number, y: number): PanelId | null {
      for (const [id, rect] of this.rectCache) {
          if (x >= rect.left && x <= rect.right && y >= rect.bottom && y <= rect.top) return id;
      }
      return null;
  }
}
