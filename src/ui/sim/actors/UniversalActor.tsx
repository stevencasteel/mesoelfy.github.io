import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { InstancedActor } from './InstancedActor';
import { AssetService } from '@/ui/sim/assets/AssetService';
import { ARCHETYPES } from '@/engine/config/Archetypes';
import { ComponentType } from '@/engine/ecs/ComponentType';
import { Tag } from '@/engine/ecs/types';
import { MATERIAL_IDS } from '@/engine/config/AssetKeys';
import { MaterialFactory } from '@/engine/graphics/MaterialFactory';
import { ShaderLib } from '@/engine/graphics/ShaderLib';
import * as THREE from 'three';

interface RenderGroup {
  key: string;
  geometryId: string;
  materialId: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  outline: THREE.ShaderMaterial | undefined;
  isBoss: boolean;
}

// GROUND LAYER: crisp near-black rim behind every enemy body (~2-3px at the default zoom).
// Only body materials get one (hostile projectile blueprints also carry Tag.ENEMY).
const OUTLINED_MATERIALS = new Set<string>([MATERIAL_IDS.ENEMY_BASE, MATERIAL_IDS.ENEMY_SHIELD, MATERIAL_IDS.BOSS_CORE]);
const OUTLINE_WIDTH = 0.07;
const BOSS_OUTLINE_WIDTH = 0.14;

const createOutlineMaterial = (key: string, isBoss: boolean) =>
  MaterialFactory.create(`MAT_OUTLINE|${key}`, {
    ...ShaderLib.presets.enemy_outline,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uOutline: { value: isBoss ? BOSS_OUTLINE_WIDTH : OUTLINE_WIDTH },
      uPhaseGrow: { value: 0 },
      uOutlineColor: { value: isBoss ? new THREE.Color(0.03, 0.006, 0.004) : new THREE.Color(0.008, 0.012, 0.02) },
    },
  });

export const UniversalActor = () => {
  const groups = useMemo(() => {
    const uniqueGroups = new Map<string, RenderGroup>();

    Object.values(ARCHETYPES).forEach(blueprint => {
      if (!blueprint.tags.includes(Tag.ENEMY)) return;

      let geometryId = blueprint.assets?.geometry;
      let materialId = blueprint.assets?.material;

      if (!geometryId || !materialId) {
          const renderDef = blueprint.components.find(c => c.type === ComponentType.RenderModel);
          if (renderDef?.data) {
              geometryId = geometryId || renderDef.data.geometryId;
              materialId = materialId || renderDef.data.materialId;
          }
      }

      if (!geometryId || !materialId) return;

      const key = `${geometryId}|${materialId}`;
      if (!uniqueGroups.has(key)) {
        try {
            const isBoss = materialId === MATERIAL_IDS.BOSS_CORE;
            uniqueGroups.set(key, {
                key,
                geometryId,
                materialId,
                geometry: AssetService.get(geometryId),
                material: AssetService.get(materialId),
                outline: OUTLINED_MATERIALS.has(materialId) ? createOutlineMaterial(key, isBoss) : undefined,
                isBoss,
            });
        } catch (e) {
            console.warn(`[UniversalActor] Failed to load assets for group: ${key}`, e);
        }
      }
    });

    return Array.from(uniqueGroups.values());
  }, []);

  // Phase 3 SYSTEM_MELTDOWN pushes the boss armour plates outward: grow its outline with them
  useFrame(() => {
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g.isBoss || !g.outline) continue;
      const bossMat = g.material as THREE.ShaderMaterial;
      const phase3 = bossMat.uniforms?.uPhase3?.value ?? 0;
      g.outline.uniforms.uPhaseGrow.value = phase3;
    }
  });

  return (
    <>
      {groups.map(group => (
        <InstancedActor
          key={group.key}
          renderKey={group.key}
          tag={Tag.ENEMY}
          geometry={group.geometry}
          material={group.material}
          outlineMaterial={group.outline}
          maxCount={2000}
          interactive={true}
        />
      ))}
    </>
  );
};
