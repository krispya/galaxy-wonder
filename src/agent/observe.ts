import type { World } from 'koota';
import { blackHoleActions } from '../black-holes/actions';
import { BlackHole } from '../black-holes/traits';
import { Position } from '../bodies/traits';
import { cosmosActions } from '../cosmos/actions';
import { VIRIAL_RADIUS } from '../halo/config';
import { type MetricSample, metricUnits } from '../measurements/metrics';
import { readMeasurements } from '../measurements/systems';
import { MeasurementHistory } from '../measurements/traits';
import { observeStellarFeedback } from '../stars/feedback';
import { Pace, Time } from '../time/traits';
import { holeParts, maxHoles } from './limits';
import type { Command, MetricsQuery } from './protocol';

// Called in the physics worker after stepping. Validate against the current population,
// since a target can merge while the request is in flight.
export function editGalaxy(world: World, command: Command) {
  if (typeof command === 'string' || !('action' in command)) return {};
  if (command.action === 'setParticles') {
    cosmosActions(world).setParticleCounts(command);
    return { resized: true, gasEdited: command.gas !== undefined };
  }
  const marking =
    command.action === 'highlight' &&
    ['blackHole', 'anatomy', ...holeParts].includes(command.target);
  if (command.action === 'spawnBlackHole' || command.action === 'focus' || marking) {
    const holes = world.query(BlackHole);
    const id = command.action === 'spawnBlackHole' ? (command.around ?? 1) : (command.id ?? 1);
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

type SelectedSample = Omit<MetricSample, 'values'> & Partial<MetricSample['values']>;

/** Read completed samples only. Polling never runs a new particle measurement. */
export function observeMetrics(world: World, revision: number, { fields, after }: MetricsQuery) {
  const history = world.get(MeasurementHistory)!;
  const cursor = history.at(-1)?.id ?? 0;
  if (after !== undefined && after > cursor)
    return { error: 'Cursor is ahead of this run. Start with after=0 to read retained history.' };

  // IDs are consecutive even when edits share a timestamp. Jump straight to the first
  // requested row so a poll at the current cursor never walks the retained history.
  const oldest = history[0]?.id ?? 1;
  const first = after === undefined ? cursor : after + 1;
  const units: Partial<typeof metricUnits> = {};
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    units[field] = metricUnits[field];
  }
  const samples = [];
  for (let i = Math.max(0, first - oldest); i < history.length; i++) {
    const { id, elapsed, edited, values } = history[i];
    const sample: SelectedSample = { id, elapsed, edited };
    for (let j = 0; j < fields.length; j++) {
      const field = fields[j];
      sample[field] = values[field];
    }
    samples.push(sample);
  }
  return {
    data: {
      elapsed: world.get(Time)!.elapsed,
      speed: world.get(Pace)!.speed,
      revision,
      cursor,
      truncated: after !== undefined && first < oldest,
      units,
      samples,
    },
  };
}

export function observeSession(world: World, revision: number) {
  const latest = world.get(MeasurementHistory)!.at(-1);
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
    measurements: {
      ...readMeasurements(world),
      initialVirialRadius: VIRIAL_RADIUS,
      sampledAtMyr: latest?.elapsed ?? null,
      cursor: latest?.id ?? 0,
    },
    stellarFeedback: observeStellarFeedback(world),
    blackHoles: holes,
  };
}
