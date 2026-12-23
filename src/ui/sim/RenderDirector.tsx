import { UniversalActor } from './actors/UniversalActor';
import { DaemonActor } from './actors/DaemonActor';
import { TelegraphActor } from './actors/TelegraphActor';
import { PlayerActor } from './actors/PlayerActor';
import { ProjectileActor } from './actors/ProjectileActor';
import { ParticleActor } from './actors/ParticleActor';

/** Everything the simulation draws, back to front: bodies first, additive layers last. */
export const RenderDirector = () => (
  <>
    <UniversalActor />
    <DaemonActor />
    <TelegraphActor />
    <PlayerActor />
    <ProjectileActor />
    <ParticleActor />
  </>
);
