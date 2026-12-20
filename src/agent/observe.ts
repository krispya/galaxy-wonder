import type { World } from 'koota';
import { blackHoleActions } from '../black-holes/actions';
import { BlackHole } from '../black-holes/traits';
import { Position } from '../bodies/traits';
import { cosmosActions } from '../cosmos/actions';
import { VIRIAL_RADIUS } from '../halo/config';
import { Measurements } from '../measurements/traits';
import { Pace, Time } from '../time/traits';
import { maxHoles } from './limits';
import type { Command } from './protocol';

// Called in the physics worker after stepping. Validate against the current population,
// since a target can merge while the request is in flight.
export function editGalaxy(world: World, command: Command) {
  if (typeof command === 'string') return {};
  if (command.action === 'setParticles') {
    cosmosActions(world).setParticleCounts(command);
    return { resized: true, gasEdited: command.gas !== undefined };
  }
  if (command.action === 'spawnBlackHole' || command.action === 'focus') {
    const holes = world.query(BlackHole);
    const id = command.action === 'focus' ? command.id : (command.around ?? 1);
    if (!holes.toArray().some((body) => body.get(BlackHole)!.id === id))
      return { error: 'Unknown black hole. Refresh the black hole list.' };
    if (command.action === 'spawnBlackHole') {
      if (holes.length >= maxHoles) return { error: 'Black hole limit reached.' };
      const [x, y, z] = command.offset;
      const body = blackHoleActions(world).spawn({ ...command, offset: { x, y, z } });
      return { spawned: body.get(BlackHole)!.id };
    }
  }
  return {};
}

export function observeSession(world: World, revision: number) {
  const { due, ...measurements } = world.get(Measurements)!;
  const { speed, rate } = world.get(Pace)!;
  const holes = world
    .query(BlackHole, Position)
    .toArray()
    .map((body) => {
      const { x, y, z } = body.get(Position)!;
      const hole = body.get(BlackHole)!;
      return {
        id: hole.id,
        mergedIds: hole.mergedIds,
        position: [x, y, z],
        mass: hole.mass,
        nuclearMass: hole.nuclearMass,
        gasDensity: hole.gasDensity,
        inflowRadius: hole.inflowRadius,
        inflowRate: hole.inflowRate,
        accretionRate: hole.accretionRate,
        eddingtonRatio: hole.eddingtonRatio,
        luminosity: hole.luminosity,
        bondiRadius: hole.bondiRadius,
        gravitationalRadius: hole.gravitationalRadius,
      };
    })
    .sort((a, b) => a.id - b.id);
  return {
    revision,
    elapsed: world.get(Time)!.elapsed,
    speed,
    rate,
    measurements: { ...measurements, initialVirialRadius: VIRIAL_RADIUS },
    blackHoles: holes,
  };
}
