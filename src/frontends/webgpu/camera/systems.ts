import { BlendCurves } from '@pmndrs/klipp';
import type { World } from 'koota';
import { type Vec3, vec3 } from 'math';
import { BlackHole } from '../../../black-holes/traits';
import { Pace } from '../../../time/traits';
import { partNames } from '../anatomy';
import { Highlights, Marker, WebGPURenderer } from '../traits';
import { cameraActions } from './actions';
import { advance, type Camera } from './rig';
import { CameraControls, OrbitCamera } from './traits';
import { aspectRatio } from './viewport';

/** Damp only the gap from switching focus so a moving black hole stays centered once we arrive. */
function followTarget(camera: Camera, focusId: number, position: Vec3, seconds: number) {
  const { pan, target } = camera;
  if (pan.id !== focusId) {
    if (pan.id) {
      vec3.subtract(pan.from, target, position);
      pan.elapsed = 0;
    }
    pan.id = focusId;
  }
  if (pan.elapsed < 1) {
    pan.elapsed = advance(pan.elapsed, seconds);
    vec3.scale(pan.offset, pan.from, BlendCurves.easeInOut(1 - pan.elapsed));
  }
  vec3.add(target, position, pan.offset);
}

/** Follow the smoothed marker and advance the orbit on the same frame clock, even when paused. */
export function moveCamera(world: World) {
  const camera = world.get(OrbitCamera)!;
  const controls = world.get(CameraControls)!;
  const seconds = controls.placing ? 0 : world.get(Pace)!.seconds;
  const holes = world.query(BlackHole, Marker).toArray();
  const selected = holes.find((body) => body.get(BlackHole)!.id === controls.focusId) ?? holes[0];
  if (selected) {
    controls.focusId = selected.get(BlackHole)!.id;
    followTarget(camera, controls.focusId, selected.get(Marker)!.position, seconds);
    vec3.copy(world.get(WebGPURenderer)!.origin, camera.target);
    const { gravitationalRadius, diskAxis } = selected.get(BlackHole)!;
    controls.steady =
      (controls.zoom?.distance ?? camera.orbit[0]) < 600 * gravitationalRadius &&
      (world.get(Highlights) ?? []).some(
        ({ target, id }) => target in partNames && id === controls.focusId
      );
    if (!controls.steady) controls.facing = undefined;
    if (controls.facing !== undefined) cameraActions(world).faceDisk(diskAxis, controls.facing);
  }
  camera.update(controls, seconds, aspectRatio(world));
}
