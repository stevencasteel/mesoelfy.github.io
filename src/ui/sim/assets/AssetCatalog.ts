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
import { EnemyTypes, WeaponIDs } from '@/engine/config/Identifiers';
import { Uniforms } from '@/engine/graphics/Uniforms';
import { PALETTE } from '@/engine/config/Palette';
import { Tag } from '@/engine/ecs/types';

let isRegistered = false;

/**
 * Sharp 8-triangle elongated tapered diamond prism laser bolt pointing along +Y.
 * Uses smooth shared-vertex normals so the central spine burns white-hot while
 * the beveled outer diamond blades blaze with saturated additive neon plasma.
 */
const createLaserBoltGeo = (): THREE.BufferGeometry => {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array([
    0.0,  0.65,  0.0,  // 0: razor forward nose
    0.0, -0.65,  0.0,  // 1: long tapered tail tip
    0.32, 0.12,  0.0,  // 2: right shoulder blade
   -0.32, 0.12,  0.0,  // 3: left shoulder blade
    0.0,  0.12,  0.14, // 4: front spine ridge
    0.0,  0.12, -0.14, // 5: back spine ridge
  ]);
  const uvs = new Float32Array([
    0.5, 1.0,
    0.5, 0.0,
    1.0, 0.6,
    0.0, 0.6,
    0.5, 0.6,
    0.5, 0.6,
  ]);
  const indices = [
    // Upper 4 forward nose facets (CCW outward)
    0, 4, 2,
    0, 3, 4,
    0, 5, 3,
    0, 2, 5,
    // Lower 4 tapering tail facets (CCW outward)
    1, 2, 4,
    1, 4, 3,
    1, 3, 5,
    1, 5, 2,
  ];
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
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
      side: THREE.FrontSide
    })
  );
  
  AssetService.registerGenerator(MATERIAL_IDS.PARTICLE, () => {
    const mat = MaterialFactory.create(MATERIAL_IDS.PARTICLE, ShaderLib.presets.particle);
    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
    return mat;
  });
  AssetService.registerGenerator(MATERIAL_IDS.PLAYER, () => new THREE.MeshBasicMaterial({ color: 0xffffff }));
  
  // Projectile Materials
  
  // Player: blazing additive neon laser bolts (Geometry Wars style)
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_PLAYER, () => {
      const mat = MaterialFactory.create('MAT_SPITTER_PLAYER', {
          ...ShaderLib.presets.spitter_proto,
          transparent: true,
          depthWrite: false,
          side: THREE.FrontSide,
          uniforms: {
              [Uniforms.INTENSITY]: { value: 0.08 },
              [Uniforms.SPEED]: { value: 2.5 }
          }
      });
      mat.blending = THREE.AdditiveBlending;
      mat.toneMapped = false;
      return mat;
  });

  // Enemy Generic: 60% Distortion (opaque FrontSide)
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_ENEMY, () => {
      return MaterialFactory.create('MAT_SPITTER_ENEMY', {
          ...ShaderLib.presets.spitter_proto,
          transparent: false,
          side: THREE.FrontSide,
          uniforms: {
              [Uniforms.INTENSITY]: { value: 0.60 }, 
              [Uniforms.SPEED]: { value: 3.0 }
          }
      });
  });

  // Hunter & Shootable Boss Orb Energy Shader
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_HUNTER, () => {
      return MaterialFactory.create(MATERIAL_IDS.PROJECTILE_HUNTER, {
          ...ShaderLib.presets.hunter_energy,
          uniforms: {
              [Uniforms.COLOR]: { value: new THREE.Color(PALETTE.ORANGE.PRIMARY) },
              [Uniforms.INTENSITY]: { value: 0.5 }, // Base distortion
              [Uniforms.SPEED]: { value: 1.0 },
              uFresnelPower: { value: 2.25 }, // 45%
              uNoiseStr: { value: 0.8 },      // 80%
              uCoreOpacity: { value: 0.8 }    // 80%
          }
      });
  });

  // Leech Pulse Energy Shader
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_LEECH, () => {
      return MaterialFactory.create(MATERIAL_IDS.PROJECTILE_LEECH, {
          ...ShaderLib.presets.hunter_energy,
          uniforms: {
              [Uniforms.COLOR]: { value: new THREE.Color(PALETTE.EMBER.PRIMARY) },
              [Uniforms.INTENSITY]: { value: 0.55 },
              [Uniforms.SPEED]: { value: 2.4 },
              uFresnelPower: { value: 2.0 },
              uNoiseStr: { value: 0.85 },
              uCoreOpacity: { value: 0.85 }
          }
      });
  });

  // Indestructible Solid Boss Orb (dense opaque crimson core + sharp hot rim)
  AssetService.registerGenerator(MATERIAL_IDS.PROJECTILE_BOSS_SOLID, () => {
      return MaterialFactory.create(MATERIAL_IDS.PROJECTILE_BOSS_SOLID, {
          ...ShaderLib.presets.hunter_energy,
          transparent: false,
          side: THREE.FrontSide,
          uniforms: {
              [Uniforms.COLOR]: { value: new THREE.Color(PALETTE.RED.CRITICAL) },
              [Uniforms.INTENSITY]: { value: 0.32 },
              [Uniforms.SPEED]: { value: 3.4 },
              uFresnelPower: { value: 1.8 },
              uNoiseStr: { value: 0.9 },
              uCoreOpacity: { value: 1.0 }
          }
      });
  });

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
  // Construct weapon geometries lazily per-asset without retaining leaked template geometries.
  // Hunter high detail reduced from 12 (3,380 tris/bullet) to 2 (80 tris/bullet) for ~40x less vertex work.
  Object.values(WEAPONS).forEach(def => {
      const isEnemy = def.tags.includes(Tag.ENEMY);
      const isLaserBolt =
          def.id === WeaponIDs.PLAYER_SPITTER || def.id === WeaponIDs.PLAYER_SNIFFER;

      if (isLaserBolt) {
          AssetService.registerGenerator(`GEO_${def.id}_HIGH`, () => createLaserBoltGeo());
          AssetService.registerGenerator(`GEO_${def.id}_LOW`, () => createLaserBoltGeo());
          AssetService.registerGenerator(`GEO_${def.id}`, () => createLaserBoltGeo());
          return;
      }
      
      AssetService.registerGenerator(`GEO_${def.id}_HIGH`, () =>
          isEnemy ? new THREE.IcosahedronGeometry(0.5, 2) : new THREE.IcosahedronGeometry(0.5, 1)
      );
      AssetService.registerGenerator(`GEO_${def.id}_LOW`, () => new THREE.IcosahedronGeometry(0.5, 0));
      AssetService.registerGenerator(`GEO_${def.id}`, () => new THREE.IcosahedronGeometry(0.5, 0));
  });
};

const createEnemyGeometry = (id: string, visual: any) => {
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

const createGeometry = (visual: any) => {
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
