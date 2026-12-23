import { BlendCurves, cameraState, hardLookAt, orbitFollow, targetPose } from '@pmndrs/klipp';
import { mat4, vec3 } from 'math';
import { farthest, halfHeight, magnification, nearest, zoomLevel } from './projection';
import type { CameraControls, ZoomRequest } from './traits';

// Avoid leaving a transition active for an extra frame from rounding 30 × 1/30.
export function advance(elapsed: number, seconds: number) {
  const next = elapsed + seconds;
  return next >= 1 - 1e-9 ? 1 : next;
}

const degrees = 180 / Math.PI;
const body = orbitFollow.createParams({ radius: 1 });

/** Klipp works in a frame centered on the selected nucleus. Keep the origin separate
 * from the eye, since adding a horizon-scale offset to a galactic position loses precision. */
export function createCamera(distance = Math.hypot(12, 32), theta = 0, phi = Math.atan2(32, 12)) {
  const rig = orbitFollow.createState();
  const shot = cameraState.create();
  const origin = targetPose.create();
  const { horizontal, vertical, radial } = rig;
  horizontal.setValue(-theta * degrees);
  vertical.setValue(90 - phi * degrees);
  horizontal.damping = vertical.damping = 0.24;
  Object.assign(horizontal.autoMove, { enabled: true, wait: 0, speed: 0.0314 * degrees, time: 0 });
  radial.range = [Math.log(nearest), Math.log(farthest)];
  radial.setValue(Math.log(distance));

  const orbit: [number, number, number] = [distance, theta, phi];
  let active: ZoomRequest | undefined;
  let from = radial.value;
  let elapsed = 0;
  let turning = false;

  function advanceOrbit(controls: CameraControls, seconds: number) {
    const previous = radial.value;
    const goal = controls.zoom;
    if (active !== goal) {
      // Start a new shot at the last rendered distance, even halfway through another move.
      from = radial.value;
      elapsed = 0;
      if (!active?.scrubbing || !goal?.scrubbing) radial.setValue(from);
      active = goal;
    }

    // A requested angle glides. A drag takes over from it at the usual pace.
    if (controls.theta || controls.phi) turning = false;
    if (controls.tilt !== undefined || controls.heading !== undefined) turning = true;
    horizontal.damping = vertical.damping = turning ? 0.6 : 0.24;
    horizontal.autoMove.enabled = !controls.steady;
    // Take the short way around to a heading.
    const around = -(controls.heading ?? 0) - horizontal.rawValue;
    horizontal.applyDelta(
      controls.heading === undefined
        ? -controls.theta * degrees
        : around - 360 * Math.round(around / 360)
    );
    vertical.applyDelta(
      controls.tilt === undefined
        ? -controls.phi * degrees
        : 90 - controls.tilt - vertical.rawValue
    );
    controls.theta = controls.phi = 0;
    controls.tilt = controls.heading = undefined;
    if (goal && !goal.scrubbing) {
      elapsed = advance(elapsed, seconds);
      // Klipp's orbit radius is logarithmic. Blend in that space across all 15 decades.
      radial.setValue(from + (Math.log(goal.distance) - from) * BlendCurves.easeInOut(elapsed));
    } else {
      radial.damping = goal ? 0.046 : controls.zooming ? 0.22 : 0.1;
      if (controls.wheel * (radial.rawValue - radial.value) < 0) radial.setValue(radial.value);
      radial.applyDelta(
        goal
          ? Math.log(goal.distance) - radial.rawValue
          : controls.wheel + 2 * controls.zooming * seconds
      );
    }
    controls.wheel = 0;

    orbitFollow.update(shot, rig, body, origin, seconds, false);
    // Preserve the exact endpoint rather than round-tripping it through exp(log(d)).
    if (radial.value !== previous) orbit[0] = Math.exp(radial.value);
    if (
      goal &&
      (goal.scrubbing ? Math.abs(radial.value - radial.rawValue) < 1e-5 : elapsed === 1)
    ) {
      radial.setValue(Math.log(goal.distance));
      orbit[0] = goal.distance;
      active = controls.zoom = undefined;
    }
    aim();
  }

  function aim() {
    orbit[1] = -horizontal.value / degrees;
    orbit[2] = (90 - vertical.value) / degrees;
    // Aim from a unit distance so even a sub-AU shot has a well-defined direction.
    vec3.scale(shot.position, shot.position, 1 / orbit[0]);
    hardLookAt.update(shot, origin.position);
  }

  orbitFollow.update(shot, rig, body, origin, 0, false);
  aim();
  shot.fov = 2 * Math.atan(halfHeight / magnification(distance)) * degrees;
  shot.far = 5000;
  const view = mat4.create();
  const projection = mat4.create();
  const target = vec3.create();
  return {
    get zoomLevel() {
      return zoomLevel(orbit[0]);
    },
    get orbit(): readonly [number, number, number] {
      return orbit;
    },
    /** The tilt in degrees that the orbit is settling toward. */
    get tilt() {
      return 90 - vertical.rawValue;
    },
    target,
    pan: { id: 0, from: vec3.create(), offset: vec3.create(), elapsed: 1 },
    view,
    projection,
    magnification: magnification(distance),
    shimmerLag: 0,
    get fov() {
      return shot.fov / degrees;
    },
    update(controls: CameraControls, seconds: number, aspect: number) {
      const previous = orbit[0] / this.magnification;
      if (seconds > 0) advanceOrbit(controls, seconds);
      mat4.fromQuat(view, shot.quaternion);
      mat4.transpose(view, view);
      const [x, y, z] = target;
      for (let row = 0; row < 3; row++) {
        view[12 + row] = -(view[row] * x + view[4 + row] * y + view[8 + row] * z);
      }
      view[14] -= orbit[0];
      this.magnification = magnification(orbit[0]);
      const scale = orbit[0] / this.magnification;
      this.shimmerLag = (this.shimmerLag + Math.log(scale / previous)) * Math.exp(-10 * seconds);
      shot.fov = 2 * Math.atan(halfHeight / this.magnification) * degrees;
      shot.near = Math.min(0.0001, 0.01 * orbit[0]);
      mat4.perspectiveZO(projection, this.fov, aspect, shot.near, shot.far);
    },
  };
}

export type Camera = ReturnType<typeof createCamera>;
