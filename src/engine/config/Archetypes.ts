import { PLAYER_CONFIG } from './PlayerConfig';
import { PhysicsConfig, CollisionLayers } from './PhysicsConfig';
import { ArchetypeIDs, WeaponIDs, EnemyTypes } from './Identifiers';
import { Tag } from '@/engine/ecs/types';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { GAME_THEME } from '@/ui/sim/config/theme';
import { GEOMETRY_IDS, MATERIAL_IDS } from './AssetKeys';
import { AI_STATE } from '@/engine/ai/AIStateTypes';
import { ENEMIES } from './defs/Enemies';
import { WEAPONS } from './defs/Weapons';

const parseHex = (hex: string) => {
    const c = parseInt(hex.replace('#', ''), 16);
    return { 
        r: ((c >> 16) & 255) / 255, 
        g: ((c >> 8) & 255) / 255, 
        b: (c & 255) / 255 
    };
};

/** Initial field values handed to a component's reset(). */
type ComponentSeed = Record<string, unknown>;

export interface ComponentBlueprint {
  type: ComponentType;
  data?: ComponentSeed;
}

const RenderComps = (
    geo: string,
    mat: string,
    colorHex: string,
    effectData: ComponentSeed = {},
    baseScale?: [number, number, number]
): ComponentBlueprint[] => [
    { type: ComponentType.RenderModel, data: { geometryId: geo, materialId: mat, ...parseHex(colorHex) } },
    {
        type: ComponentType.RenderTransform,
        data: {
            scale: 1.0,
            baseScaleX: baseScale ? baseScale[0] : 1.0,
            baseScaleY: baseScale ? baseScale[1] : 1.0,
            baseScaleZ: baseScale ? baseScale[2] : 1.0
        }
    },
    { type: ComponentType.RenderEffect, data: { ...effectData } }
];

export interface EntityBlueprint {
  id: string;
  tags: Tag[];
  aiLogic?: string;
  assets?: { geometry: string; material: string; };
  components: ComponentBlueprint[];
}

const BLUEPRINTS: Record<string, EntityBlueprint> = {
  [ArchetypeIDs.PLAYER]: {
    id: ArchetypeIDs.PLAYER,
    tags: [Tag.PLAYER],
    components: [
      { type: ComponentType.Identity, data: { variant: 'PLAYER' } },
      { type: ComponentType.Transform, data: { x: 0, y: 0, rotation: 0, scale: 1 } },
      { type: ComponentType.Motion, data: { friction: 0.9 } },
      { type: ComponentType.Health, data: { max: PLAYER_CONFIG.maxHealth } },
      { type: ComponentType.State, data: { current: AI_STATE.IDLE } },
      { type: ComponentType.Collider, data: { radius: PhysicsConfig.HITBOX.PLAYER, layer: CollisionLayers.PLAYER, mask: PhysicsConfig.MASKS.PLAYER } },
      { type: ComponentType.StateColor, data: {
          base: GAME_THEME.turret.base,
          damaged: GAME_THEME.vfx.damage,
          dead: '#FF003C',
          repair: GAME_THEME.turret.repair,
          reboot: '#9E4EA5'
      }},
      ...RenderComps(GEOMETRY_IDS.PLAYER, MATERIAL_IDS.PLAYER, GAME_THEME.turret.base, { spawnProgress: 1.0 }) 
    ]
  }
};

Object.values(ENEMIES).forEach(def => {
    const geoId = `GEO_${def.id.toUpperCase()}`;
    let matId: string = MATERIAL_IDS.ENEMY_BASE;
    if (def.id === EnemyTypes.AEGIS) matId = MATERIAL_IDS.ENEMY_SHIELD;
    else if (def.id === EnemyTypes.BOSS_OVERLORD) matId = MATERIAL_IDS.BOSS_CORE;

    const spawnDuration = def.params?.spawnDuration ?? 1.5;

    const comps: ComponentBlueprint[] = [
      { type: ComponentType.Identity, data: { variant: def.id } },
      { type: ComponentType.Transform, data: { scale: 1.0 } },
      { type: ComponentType.Health, data: { max: def.health } },
      { type: ComponentType.Motion, data: { friction: def.physics.friction } },
      { type: ComponentType.Collider, data: { radius: def.physics.radius, layer: CollisionLayers.ENEMY, mask: PhysicsConfig.MASKS.ENEMY } },
      { type: ComponentType.State, data: { current: AI_STATE.SPAWN, timers: { spawn: spawnDuration } } },
      ...RenderComps(geoId, matId, def.visual.color, { elasticity: 0.1, spawnProgress: 0.0 }, def.visual.scale) 
    ];

    if (def.damage > 0) comps.push({ type: ComponentType.Combat, data: { damage: def.damage } });

    if (def.ai === 'daemon') {
        comps.push({ type: ComponentType.Orbital, data: { radius: 4.0, speed: 1.5, angle: 0 } });
        comps.push({ type: ComponentType.Target, data: { type: 'ENEMY' } });
        const col = comps.find((c) => c.type === ComponentType.Collider);
        if (col?.data) { col.data.layer = CollisionLayers.PLAYER; col.data.mask = PhysicsConfig.MASKS.PLAYER; }
    } else {
        const targetType = (def.ai === EnemyTypes.DRILLER || def.ai === EnemyTypes.LEECH) ? 'PANEL' : 'PLAYER';
        comps.push({ type: ComponentType.Target, data: { type: targetType } });
    }

    BLUEPRINTS[def.id] = {
        id: def.id,
        tags: def.id === 'daemon' ? [Tag.PLAYER] : [Tag.ENEMY, Tag.OBSTACLE],
        aiLogic: def.ai,
        assets: { geometry: geoId, material: matId },
        components: comps
    };
});

Object.values(WEAPONS).forEach(def => {
    const geoId = `GEO_${def.id}`;
    
    let matId: string = MATERIAL_IDS.PROJECTILE_PLAYER;
    if (def.id === WeaponIDs.LEECH_PULSE) matId = MATERIAL_IDS.PROJECTILE_LEECH;
    else if (def.id === WeaponIDs.BOSS_ORB_SOLID) matId = MATERIAL_IDS.PROJECTILE_BOSS_SOLID;
    else if (def.id === WeaponIDs.BOSS_ORB || def.visual.material === 'PROJECTILE_HUNTER') matId = MATERIAL_IDS.PROJECTILE_HUNTER;
    else if (def.visual.material === 'PROJECTILE_ENEMY') matId = MATERIAL_IDS.PROJECTILE_ENEMY;
    
    const isEnemy = def.tags.includes(Tag.ENEMY);
    const layer = isEnemy ? CollisionLayers.ENEMY_PROJECTILE : CollisionLayers.PLAYER_PROJECTILE;
    const mask = isEnemy ? PhysicsConfig.MASKS.ENEMY_PROJECTILE : PhysicsConfig.MASKS.PLAYER_PROJECTILE;
    const radius = def.visual.radius ?? (isEnemy ? PhysicsConfig.HITBOX.HUNTER_BULLET : PhysicsConfig.HITBOX.BULLET);
    const maxHealth = def.id === WeaponIDs.BOSS_ORB_SOLID ? 9999 : def.damage;

    const comps: ComponentBlueprint[] = [
      { type: ComponentType.Transform, data: { scale: 1.0 } },
      { type: ComponentType.Motion, data: { friction: 0 } },
      { type: ComponentType.Lifetime, data: { remaining: def.life, total: def.life } },
      { type: ComponentType.Combat, data: { damage: def.damage } },
      { type: ComponentType.Health, data: { max: maxHealth } }, 
      { type: ComponentType.Collider, data: { radius, layer, mask } },
      { type: ComponentType.Projectile, data: { configId: def.id, state: 'FLIGHT', ownerId: -1 } },
      { type: ComponentType.RenderModel, data: { geometryId: geoId, materialId: matId, ...parseHex(def.visual.color) } },
      { type: ComponentType.RenderTransform, data: { 
          scale: 1.0, 
          baseScaleX: def.visual.scale[0], 
          baseScaleY: def.visual.scale[1], 
          baseScaleZ: def.visual.scale[2] 
      }}
    ];

    if (def.behavior?.spinSpeed) {
        comps.push({ type: ComponentType.AutoRotate, data: { speed: def.behavior.spinSpeed } });
    }

    BLUEPRINTS[def.id] = { id: def.id, tags: def.tags, components: comps };
});

export const ARCHETYPES = BLUEPRINTS;
