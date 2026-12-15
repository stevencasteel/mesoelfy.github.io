import { RenderRegistry } from './RenderRegistry';

// Core Actors
import { PlayerActor } from '../actors/PlayerActor';
import { ParticleActor } from '../actors/ParticleActor';
import { DaemonActor } from '../actors/DaemonActor';
import { TelegraphActor } from '../actors/TelegraphActor';
import { ArenaDistortionActor } from '../actors/ArenaDistortionActor';

// The New Generic Systems
import { UniversalActor } from '../actors/UniversalActor';
import { ProjectileActor } from '../actors/ProjectileActor'; // NEW

export const registerAllRenderers = () => {
  // 0. Arena-wide distortion layer (ripples / gravity well over the dashboard, drawn first)
  RenderRegistry.register(ArenaDistortionActor);

  // 1. Opaque / Depth-Writing Geometry (Draw First)
  RenderRegistry.register(UniversalActor); // Enemies
  RenderRegistry.register(DaemonActor); 
  
  // 2. Transparent / Additive Geometry (Draw Last)
  RenderRegistry.register(TelegraphActor); // Beams, Tethers, Spawn Rings, Boss Lanes
  RenderRegistry.register(PlayerActor);
  RenderRegistry.register(ProjectileActor); // REPLACES ProjectileRenderer
  
  // Particles must be absolutely last to composite correctly over everything
  RenderRegistry.register(ParticleActor);
  
  console.log('[RenderCatalog] Visual Components Registered.');
};
