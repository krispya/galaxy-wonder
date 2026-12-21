import { editGalaxy, observeMetrics, observeSession } from '../../agent/observe';
import type { Command } from '../../agent/protocol';
import { blackHoleActions, type SpawnBlackHole } from '../../black-holes/actions';
import { cosmosActions, type ParticleCounts } from '../../cosmos/actions';
import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../../halo/config';
import { observeGalaxy, physics, runSteps } from '../../schedule';
import { timeActions } from '../../time/actions';
import { updateTime } from '../../time/systems';
import { Pace } from '../../time/traits';
import { createPool } from '../../workers/pool';
import { Workers } from '../../workers/traits';
import { createWorld } from '../../world';
import { attachSprites, spriteActions } from './actions';
import { startFlashes } from './flashes';
import { FLOW_LENGTH } from './gas-flow';
import { snapshot, type Snapshot } from './snapshot';

export type FrameRequest = {
  now: number;
  speed: number;
  visible: boolean;
  counts?: ParticleCounts;
  spawns?: SpawnBlackHole[];
  command?: Command;
  data: Float32Array<ArrayBuffer>;
};
export type FrameResponse = {
  rate: number;
  behind: boolean;
  frame?: Snapshot;
  observation?: ReturnType<typeof observeSession>;
  metrics?: ReturnType<typeof observeMetrics>;
  spawned?: number;
  error?: string;
  data: Float32Array<ArrayBuffer>;
};

// The worker captures events after every step, including steps between two draws.
const simulationSchedule = [...physics, startFlashes];
const world = createWorld();
if (typeof SharedArrayBuffer !== 'undefined' && typeof Worker !== 'undefined') {
  const count = Math.min(7, Math.max(0, navigator.hardwareConcurrency - 2));
  // Loading a nested worker can need the coordinator's event loop. Only wait on
  // helpers that have already started listening for work.
  const helpers: Worker[] = [];
  world.add(Workers(createPool(helpers)));
  for (let i = 0; i < count; i++) {
    const helper = new Worker(new URL('../../helpers/worker.ts', import.meta.url), {
      type: 'module',
    });
    helper.addEventListener('message', () => helpers.push(helper), { once: true });
  }
}
const cosmos = cosmosActions(world);
cosmos.initialize();
spriteActions(world).attach();
// The initial force solve seeds the camera target and establishes the first step at time zero.
for (const system of simulationSchedule) system(world);
let darkMatter = false;
let revision = 0;

self.onmessage = ({ data: request }: MessageEvent<FrameRequest>) => {
  const { now, speed, visible, counts, spawns, data } = request;
  timeActions(world).setSpeed(speed);
  updateTime(world, now, 0.1);
  const deadline = performance.now() + 30;
  const { stepped, behind } = runSteps(
    world,
    simulationSchedule,
    () => performance.now() < deadline
  );
  const reply: FrameResponse = { rate: world.get(Pace)!.rate, behind, data };
  // Publish input at this instant, even between adaptive steps or while paused.
  if (counts) cosmos.setParticleCounts(counts);
  if (spawns) for (const spawn of spawns) blackHoleActions(world).spawn(spawn);
  const { command } = request;
  const edit =
    typeof command === 'object' && 'action' in command ? editGalaxy(world, command) : undefined;
  const gasEdited = counts?.gas !== undefined || !!edit?.gasEdited;
  const edited = counts || spawns || edit?.resized || edit?.spawned;
  if (edited) {
    attachSprites(world);
    observeGalaxy(world, { gasEdited, spawned: !!(spawns || edit?.spawned) });
  } else if (stepped || !data.length) observeGalaxy(world);
  if (stepped || edited || (edit && !edit.error)) revision++;
  if (edit?.error) reply.error = edit.error;
  else if (typeof command === 'object' && 'query' in command) {
    reply.metrics = observeMetrics(world, revision, command);
  } else if (command) {
    reply.observation = observeSession(world, revision);
    reply.spawned = edit?.spawned;
  }
  if (edited || stepped || visible !== darkMatter || !data.length) {
    // Gas needs 16 floats, a star needs 12 and dark matter needs 5.
    const capacity = 16 * MAX_GAS_COUNT + 5 * MAX_DARK_MATTER_COUNT;
    if (!data.length) reply.data = new Float32Array(capacity + FLOW_LENGTH);
    reply.frame = snapshot(world, visible, reply.data, reply.data.subarray(capacity), gasEdited);
    darkMatter = visible;
  }
  self.postMessage(reply, { transfer: [reply.data.buffer] });
};
