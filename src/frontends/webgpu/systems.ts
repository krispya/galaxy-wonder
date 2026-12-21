import type { World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Measurements } from '../../measurements/traits';
import { updateTime } from '../../time/systems';
import { Pace, Time } from '../../time/traits';
import { cameraActions } from './camera/actions';
import { CameraControls, OrbitCamera } from './camera/traits';
import { draw } from './renderer';
import type { Snapshot } from './snapshot';
import { Flash, Marker, Playback, WebGPURenderer } from './traits';

/** Apply a simulation snapshot to the rendering world before the next frame. */
export function present(world: World, frame: Snapshot) {
  const renderer = world.get(WebGPURenderer)!;
  const { layers } = renderer;
  layers.gas.count = world.get(Playback)!.receive(frame);
  layers.stars.count = layers.nebulae.count = frame.stars;
  if (!frame.stars) renderer.nearbyStars = 0;
  layers.darkMatter.count = frame.darkMatter;
  world.set(Time, frame.time);
  world.set(Measurements, frame.measurements);
  for (const flash of frame.bursts) world.spawn(Flash(flash));

  // Table order can change when a neighbor merges. Keep each marker with its own hole.
  const markers = new Map(
    world
      .query(BlackHole)
      .toArray()
      .map((e) => [e.get(BlackHole)!.id, e])
  );
  const firstCompanion = markers.size === 1 && frame.holes.length > 1;
  for (const { hole, position } of frame.holes) {
    const body = markers.get(hole.id);
    if (body) {
      const merged = body.get(BlackHole)!.mergedIds.length !== hole.mergedIds.length;
      if (frame.gasEdited && body.has(Marker)) body.get(Marker)!.lens.time = -1;
      if (body.has(Marker) && (merged || firstCompanion)) {
        body.set(Marker, { position: [position.x, position.y, position.z], velocity: [0, 0, 0] });
      }
      body.set(BlackHole, hole);
      body.set(Position, position);
      markers.delete(hole.id);
    } else world.spawn(BlackHole(hole), Position(position));
  }
  for (const entity of markers.values()) entity.destroy();
  const focusId = world.get(CameraControls)?.focusId;
  if (focusId !== undefined && markers.has(focusId)) {
    const remnant = frame.holes.find(({ hole }) => hole.mergedIds.includes(focusId));
    cameraActions(world).focus(remnant?.hole.id ?? 1);
  }
}

/** Starts a frame at a time in milliseconds. A long gap between frames counts as a tenth of a second. */
export function updateFrame(world: World, now: number) {
  updateTime(world, now, 0.1);
}

export function interpolateSprites(world: World) {
  const { seconds, speed } = world.get(Pace)!;
  const renderer = world.get(WebGPURenderer)!;
  renderer.elapsed = world.get(Playback)!.advance(
    seconds,
    speed,
    ({ layer, column, values }) => {
      if (layer === 'stars' && column === 'state')
        renderer.nearbyStars = values.length - 3 * renderer.layers.stars.count;
      renderer.device.queue.writeBuffer(renderer.layers[layer].columns[column], 0, values);
    },
    renderer.uploadVolume,
    world.get(OrbitCamera)!.target
  );
}

// Hold the opening exposure while the halo cools. Once stars form, allow
// a third of a stop less light in bright galaxies and adapt over about a second.
export function adaptExposure(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { brightness } = renderer;
  const target = renderer.layers.stars.count > 0 && brightness > 0 ? 0.0027 / brightness : 1 / 0.6;
  const exposure = Math.min(Math.max(target, 1 / 0.75), 400);
  renderer.exposure *= (exposure / renderer.exposure) ** (1 - Math.exp(-world.get(Pace)!.seconds));
}

export function render(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { speed, seconds } = world.get(Pace)!;
  // Stellar glints run in viewing seconds at every playback speed.
  if (speed > 0) renderer.viewTime += seconds;
  draw(renderer, world.get(OrbitCamera)!);
}
