import { useMemo } from 'react';
import { InstancedActor } from './InstancedActor';
import { AssetService } from '@/ui/sim/assets/AssetService';
import { PROJECTILE_BOSS_HOLLOW } from '@/ui/sim/assets/AssetCatalog';
import { Tag } from '@/engine/ecs/types';
import { WEAPONS } from '@/engine/config/defs/Weapons';
import { WeaponIDs } from '@/engine/config/Identifiers';
import { useStore } from '@/engine/state/global/useStore';
import { MATERIAL_IDS } from '@/engine/config/AssetKeys';

export const ProjectileActor = () => {
  const graphicsMode = useStore(s => s.graphicsMode);
  
  const suffix = graphicsMode === 'HIGH' ? '_HIGH' : '_LOW';

  // Map weapons to their specific materials (must match Archetypes.ts render keys)
  const renderItems = useMemo(() => Object.values(WEAPONS).map(def => {
      // Fallback strings added to prevent runtime crash during HMR cycles
      let matKey: string = (MATERIAL_IDS && MATERIAL_IDS.PROJECTILE_PLAYER) || 'MAT_PROJECTILE_PLAYER';
      
      if (def.id === WeaponIDs.LEECH_PULSE) {
          matKey = (MATERIAL_IDS && MATERIAL_IDS.PROJECTILE_LEECH) || 'MAT_PROJECTILE_LEECH';
      }
      else if (def.id === WeaponIDs.BOSS_ORB_SOLID) {
          matKey = (MATERIAL_IDS && MATERIAL_IDS.PROJECTILE_BOSS_SOLID) || 'MAT_PROJECTILE_BOSS_SOLID';
      }
      else if (def.id === WeaponIDs.BOSS_ORB || def.visual.material === 'PROJECTILE_HUNTER') {
          matKey = (MATERIAL_IDS && MATERIAL_IDS.PROJECTILE_HUNTER) || 'MAT_PROJECTILE_HUNTER';
      }
      else if (def.visual.material === 'PROJECTILE_ENEMY') {
          matKey = (MATERIAL_IDS && MATERIAL_IDS.PROJECTILE_ENEMY) || 'MAT_PROJECTILE_ENEMY';
      }

      return {
          isHostile: def.tags.includes(Tag.ENEMY),
          baseId: def.id,
          geoKey: `GEO_${def.id}${suffix}`,
          // The renderKey MUST match what Spawner/RenderSystem uses to pack the buffer.
          renderKey: `GEO_${def.id}|${matKey}`,
          // Destructible boss orbs draw with their own hollow-ring material (same render key)
          matKey: def.id === WeaponIDs.BOSS_ORB ? PROJECTILE_BOSS_HOLLOW : matKey
      };
  }), [suffix]);

  // Bullets always composite above the player ship & its under-glow (threat readability)
  return (
    <>
      {renderItems.map(item => (
        <InstancedActor
          key={item.baseId} 
          renderKey={item.renderKey}
          tag={Tag.PROJECTILE} 
          geometry={AssetService.get(item.geoKey)} 
          material={AssetService.get(item.matKey)} 
          maxCount={2000}
          interactive={false}
          renderOrder={item.isHostile ? 42 : 40}
        />
      ))}
    </>
  );
};
