import type { VisualDef } from '@/engine/config/defs/types';
import * as THREE from 'three';
import { AssetService } from './AssetService';
import {
  addBarycentricCoordinates,
  createHunterSpear,
  createAegisPrism,
  createMitosisCell,
  createMitosisShard,
  createSplicerLance,
  createLeechParasite,
  createBossOverlord,
} from '@/engine/math/GeometryUtils';
import { MaterialFactory } from '@/engine/graphics/MaterialFactory';
import { ShaderLib } from '@/engine/graphics/ShaderLib';
import { MATERIAL_IDS, GEOMETRY_IDS } from '@/engine/config/AssetKeys';
import { ENEMIES } from '@/engine/config/defs/Enemies';
import { WEAPONS } from '@/engine/config/defs/Weapons';
import { EnemyTypes } from '@/engine/config/Identifiers';
import { applyGlowBlending } from '@/engine/graphics/GlowBlending';
import { setDisplayColor } from '@/engine/graphics/ColorUtils';
import { PALETTE } from '@/engine/config/Palette';

let isRegistered = false;

/** Render-side material for the destructible BOSS_ORB (its ECS render key keeps MAT_PROJECTILE_HUNTER). */
export const PROJECTILE_BOSS_HOLLOW = 'MAT_PROJECTILE_BOSS_HOLLOW';

// Hostile projectile rim colours. COLOR GRAMMAR: enemy bullets are the ONLY hot-pink /
// magenta things on screen (white core + #FF2D8A / #FF3BD4 rim).
const HOSTILE_RED = PALETTE.BULLET.RIM;
const HOSTILE_MAGENTA = PALETTE.BULLET.RIM_HOT;

/** Premultiplied "over" blending (shader outputs rgb * a): lets a bullet draw its dark outline band. */
const applyPremultipliedOver = (mat: THREE.Material) => {
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = THREE.OneMinusSrcAlphaFactor;
  mat.blendEquationAlpha = THREE.AddEquation;
  mat.blendSrcAlpha = THREE.OneFactor;
  mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.needsUpdate = true;
  return mat;
};

export const registerAllAssets = () => {
  if (isRegistered) return;
  isRegistered = true;

  // 1. Static Materials
  AssetService.registerGenerator(MATERIAL_IDS.ENEMY_BASE, () =>
    MaterialFactory.create(MATERIAL_IDS.ENEMY_BASE, {
      ...ShaderLib.presets.enemy,
      transparent: false,
      side: THREE.FrontSide
    })
  );

  AssetService.registerGenerator(MATERIAL_IDS.ENEMY_SHIELD, () =>
    MaterialFactory.create(MATERIAL_IDS.ENEMY_SHIELD, {
      ...ShaderLib.presets.enemy_shield,
      transparent: false,
      side: THREE.FrontSide
    })
  );

  AssetService.registerGenerator(MATERIAL_IDS.BOSS_CORE, () =>
    MaterialFactory.create(MATERIAL_IDS.BOSS_CORE, {
      ...ShaderLib.presets.boss_core,
      transparent: false,
      side: THREE.FrontSide,
      uniforms: {
        // 0 -> 1 blend into the Phase 3 SYSTEM_MELTDOWN look (driven by RenderSystem)
        uPhase3: { value: 0 }
      }
    })
  );
  
  AssetService.registerGenerator(MATERIAL_IDS.PARTICLE, () => {
    const mat = MaterialFactory.create(MATERIAL_IDS.PARTICLE, {
      ...ShaderLib.presets.particle,
      // (x, y, active) of the player ship: blooms are capped around it (ParticleActor updates it)
      uniforms: { uPlayer: { value: new THREE.Vector3(0, 0, 0) } }
    });
    applyGlowBlending(mat);
    // Sparks & debris always composite above bodies (Geometry Wars style)
    mat.depthTest = false;
    return mat;
  });
  AssetService.registerGenerator(MATERIAL_IDS.PLAYER, () => new THREE.MeshBasicMaterial({ color: 0xffffff }));
  
  // Projectile Materials
  // Faction-keyed: the shaders below ignore per-shot hue so every player shot reads as the
  // reserved white-cyan identity and every hostile shot as hot-white core + red/magenta rim.

  // Player faction (spitter / sniffer bolts, purge & daemon orbs): bright elongated cyan-white bolts
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_PLAYER, () => {
      const mat = MaterialFactory.create(MATERIAL_IDS.PROJECTILE_PLAYER, {
          ...ShaderLib.presets.player_bolt,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide
      });
      applyGlowBlending(mat);
      mat.depthTest = false;
      return mat;
  });

  // Hostile faction: one shared bullet language for enemy + boss projectiles
  const createHostileOrb = (id: string, rimHex: string, solid: boolean, hollow = false) => () => {
      const mat = MaterialFactory.create(id, {
          ...ShaderLib.presets.hostile_orb,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          uniforms: {
              uRimColor: { value: setDisplayColor(new THREE.Color(), rimHex) },
              uSolid: { value: solid ? 1.0 : 0.0 },
              uHollow: { value: hollow ? 1.0 : 0.0 },
              uQuadScale: { value: solid ? 1.75 : hollow ? 1.95 : 1.85 }
          }
      });
      applyPremultipliedOver(mat);
      mat.depthTest = false;
      return mat;
  };

  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_ENEMY, createHostileOrb(MATERIAL_IDS.PROJECTILE_ENEMY, HOSTILE_RED, false));
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_HUNTER, createHostileOrb(MATERIAL_IDS.PROJECTILE_HUNTER, HOSTILE_MAGENTA, false));
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_LEECH, createHostileOrb(MATERIAL_IDS.PROJECTILE_LEECH, HOSTILE_RED, false));
  // NieR split: BOSS_ORB_SOLID = indestructible solid magenta orb + dark rim + shell;
  // BOSS_ORB = DESTRUCTIBLE hollow pink ring + white centre dot (ProjectileActor maps it here)
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_BOSS_SOLID, createHostileOrb(MATERIAL_IDS.PROJECTILE_BOSS_SOLID, HOSTILE_MAGENTA, true));
  AssetService.registerGenerator(PROJECTILE_BOSS_HOLLOW, createHostileOrb(PROJECTILE_BOSS_HOLLOW, HOSTILE_RED, false, true));

  // 2. Static Geometries
  AssetService.registerGenerator(GEOMETRY_IDS.PLAYER, () => new THREE.BoxGeometry(1, 1, 1));
  AssetService.registerGenerator(GEOMETRY_IDS.PARTICLE, () => new THREE.PlaneGeometry(0.3, 0.3));

  // Explicit Gauntlet procedural enemy geometries
  AssetService.registerGenerator(GEOMETRY_IDS.AEGIS, () => createAegisPrism());
  AssetService.registerGenerator(GEOMETRY_IDS.MITOSIS, () => createMitosisCell());
  AssetService.registerGenerator(GEOMETRY_IDS.MITOSIS_SHARD, () => createMitosisShard());
  AssetService.registerGenerator(GEOMETRY_IDS.SPLICER, () => createSplicerLance());
  AssetService.registerGenerator(GEOMETRY_IDS.LEECH, () => createLeechParasite());
  AssetService.registerGenerator(GEOMETRY_IDS.BOSS_OVERLORD, () => createBossOverlord());

  // 3. Dynamic Registration (Enemies)
  Object.values(ENEMIES).forEach(def => {
      const key = `GEO_${def.id.toUpperCase()}`;
      AssetService.registerGenerator(key, () => createEnemyGeometry(def.id, def.visual));
  });

  // 4. Dynamic Registration (Weapons)
  // Every projectile is a single billboarded quad: the faction shaders (player_bolt /
  // hostile_orb) build the bolt / orb silhouette procedurally from the instance scale.
  Object.values(WEAPONS).forEach(def => {
      const quad = () => new THREE.PlaneGeometry(1, 1);
      AssetService.registerGenerator(`GEO_${def.id}_HIGH`, quad);
      AssetService.registerGenerator(`GEO_${def.id}_LOW`, quad);
      AssetService.registerGenerator(`GEO_${def.id}`, quad);
  });
};

const createEnemyGeometry = (id: string, visual: VisualDef) => {
    switch (id) {
        case EnemyTypes.DRILLER: {
            const height = 0.64;
            const radius = 0.5;
            const geo = new THREE.ConeGeometry(radius, height, 4);
            geo.translate(0, -height / 2, 0);
            return addBarycentricCoordinates(geo);
        }
        case EnemyTypes.AEGIS:
            return createAegisPrism();
        case EnemyTypes.MITOSIS:
            return createMitosisCell();
        case EnemyTypes.MITOSIS_SHARD:
            return createMitosisShard();
        case EnemyTypes.SPLICER:
            return createSplicerLance();
        case EnemyTypes.LEECH:
            return createLeechParasite();
        case EnemyTypes.BOSS_OVERLORD:
            return createBossOverlord();
        default:
            return createGeometry(visual);
    }
};

const createGeometry = (visual: VisualDef) => {
    let geo;
    switch (visual.model) {
        case 'CONE': geo = new THREE.ConeGeometry(0.5, visual.height || 1, visual.segments || 4); break;
        case 'ICOSA': geo = new THREE.IcosahedronGeometry(visual.radius || 1, visual.detail || 0); break;
        case 'OCTA': geo = new THREE.OctahedronGeometry(visual.radius || 0.5, 0); break;
        case 'TETRA': geo = new THREE.TetrahedronGeometry(1, 0); break;
        case 'SPHERE': geo = new THREE.IcosahedronGeometry(1, 1); break;
        case 'CAPSULE': geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6); break;
        case 'CYLINDER': geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8); break;
        case 'TORUS': geo = new THREE.TorusGeometry(0.8, 0.2, 4, 8); break;
        case 'BOX': geo = new THREE.BoxGeometry(1, 1, 1); break;
        case 'CUSTOM_HUNTER': return createHunterSpear(); 
        default: geo = new THREE.BoxGeometry(1,1,1); break;
    }
    return addBarycentricCoordinates(geo);
};
