import { mat4, spherical, type Vec3, vec3 } from 'math';

// The closest view is inside the shadow of even the first black hole.
const nearest = 1e-12;
const farthest = 2000;
const halfHeight = Math.tan((25 * Math.PI) / 180);

// Avoid leaving a transition active for an extra frame from rounding 30 × 1/30.
function advance(elapsed: number, seconds: number) {
  const next = elapsed + seconds;
  return next >= 1 - 1e-9 ? 1 : next;
}

// Focus and zoom travel together for one second. Smoothstep on the remaining
// fraction gives zero velocity at both ends and an exact stop at any scale.
function remaining(elapsed: number) {
  const t = Math.max(0, 1 - elapsed);
  return t * t * (3 - 2 * t);
}

type ZoomTarget = { from: number; distance: number; elapsed: number; scrubbing: boolean };

function zoomLevel(distance: number) {
  return Math.log(farthest / distance) / Math.log(farthest / nearest);
}

export function zoomDistance(level: number) {
  return farthest * (nearest / farthest) ** level;
}

// Narrow the lens from 200 pc down to a few AU to keep passing stars in view.
function magnification(distance: number) {
  const focus = Math.min(1, Math.max(0, Math.log10(0.2 / distance) / 7));
  return 1 + 1.4 * focus * focus * (3 - 2 * focus);
}

function spanAt(distance: number, aspect: number) {
  return (2 * distance * halfHeight * Math.min(1, aspect)) / magnification(distance);
}

/** Invert the changing field of view in log distance, from halo to horizon scales. */
export function distanceForSpan(spanKpc: number, aspect: number) {
  if (spanKpc < spanAt(nearest, aspect) || spanKpc > spanAt(farthest, aspect)) return;
  let low = nearest;
  let high = farthest;
  for (let i = 0; i < 50; i++) {
    const mid = Math.sqrt(low * high);
    if (spanAt(mid, aspect) < spanKpc) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * A camera that slowly orbits a target. Dragging the ruler uses a fast damped response.
 * Turns, pinches, wheel and arrow key movements ease out.
 */
export function createCamera() {
  const camera = {
    focusId: 1,
    placing: false,
    target: vec3.create(),
    pan: { id: 0, from: vec3.create(), offset: vec3.create(), elapsed: 1 },
    // The way from the target to the camera, one unit long
    back: vec3.create(),
    // Distance, angle around the y axis from +z, and angle down from +y
    orbit: spherical.create(),
    // Turn and zoom still to be applied, eased out over the next frames. Zoom is in e-folds of
    // the distance
    spin: { theta: 0, phi: 0, zoom: 0, wheel: 0 },
    // Which way a held arrow key zooms, in for -1 and out for 1
    zooming: 0,
    zoomTarget: undefined as ZoomTarget | undefined,
    // Equal distances along the slider change the viewing distance by equal factors.
    get zoomLevel() {
      return zoomLevel(this.orbit[0]);
    },
    view: mat4.create(),
    projection: mat4.create(),
    magnification: 1,
    shimmerLag: 0,
    get fov() {
      return 2 * Math.atan(halfHeight / this.magnification);
    },
  };
  // Looks across the disk at a low angle. The halo spins about the y axis, so the disk forms flat
  // across x and z
  spherical.setFromVec3(camera.orbit, [0, 12, 32]);

  return camera;
}

export type Camera = ReturnType<typeof createCamera>;
const up = vec3.fromValues(0, 1, 0);

export function aimZoom(camera: Camera, distance: number, scrubbing = false) {
  camera.spin.zoom = camera.spin.wheel = camera.zooming = 0;
  const goal = camera.zoomTarget;
  if (goal?.distance === distance && goal.scrubbing === scrubbing) return;
  const from = camera.orbit[0];
  camera.zoomTarget = from === distance ? undefined : { from, distance, elapsed: 0, scrubbing };
}

function advanceZoom(camera: Camera, seconds: number) {
  const goal = camera.zoomTarget;
  if (!goal || seconds <= 0) return;
  const { orbit } = camera;
  // Interpolate log distance so each factor of ten takes the same share of the move.
  // A continuously moving pointer needs to catch up without restarting the ease-in.
  goal.elapsed = advance(goal.elapsed, seconds);
  const start = goal.scrubbing ? orbit[0] : goal.from;
  const weight = goal.scrubbing ? Math.exp(-36 * seconds) : remaining(goal.elapsed);
  const gap = Math.log(start / goal.distance) * weight;
  if (weight === 0 || (goal.scrubbing && Math.abs(gap) < 1e-5)) {
    orbit[0] = goal.distance;
    camera.zoomTarget = undefined;
  } else orbit[0] = goal.distance * Math.exp(gap);
}

export function observeCamera(camera: Camera, aspect: number, darkMatterVisible: boolean) {
  const { focusId, orbit, zoomTarget } = camera;
  function scale(distance: number) {
    return { distance, zoomLevel: zoomLevel(distance), spanKpc: spanAt(distance, aspect) };
  }
  return {
    focusId,
    ...scale(orbit[0]),
    theta: orbit[1],
    phi: orbit[2],
    darkMatterVisible,
    minSpanKpc: spanAt(nearest, aspect),
    maxSpanKpc: spanAt(farthest, aspect),
    zoomTarget: zoomTarget ? scale(zoomTarget.distance) : null,
    transitioning:
      !!zoomTarget || camera.pan.elapsed < 1 || (camera.pan.id !== 0 && camera.pan.id !== focusId),
  };
}

/** Subtract the target before rotating so horizon-scale offsets survive a long pan. */
export function viewPosition(camera: Camera, x: number, y: number, z: number): Vec3 {
  const { view, target, orbit } = camera;
  x -= target[0];
  y -= target[1];
  z -= target[2];
  return [
    view[0] * x + view[4] * y + view[8] * z,
    view[1] * x + view[5] * y + view[9] * z,
    view[2] * x + view[6] * y + view[10] * z - orbit[0],
  ];
}

/** Damp only the gap from switching focus so a moving black hole stays centered once we arrive. */
export function followTarget(camera: Camera, position: Vec3, seconds: number) {
  const { focusId, pan, target } = camera;
  if (pan.id !== focusId) {
    if (pan.id) {
      vec3.subtract(pan.from, target, position);
      pan.elapsed = 0;
    }
    pan.id = focusId;
  }
  if (pan.elapsed < 1) {
    if (!camera.placing) pan.elapsed = advance(pan.elapsed, seconds);
    vec3.scale(pan.offset, pan.from, remaining(pan.elapsed));
  }
  vec3.add(target, position, pan.offset);
}

/**
 * Turn a normalized screen point into an offset from the selected black hole.
 * The right and up rows of the view matrix carry that offset back into world space.
 */
export function placementOffset(camera: Camera, x: number, y: number) {
  const { view, projection, orbit, pan } = camera;
  const right = ((2 * x - 1) * orbit[0]) / projection[0];
  const up = ((1 - 2 * y) * orbit[0]) / projection[5];
  return {
    x: pan.offset[0] + right * view[0] + up * view[1],
    y: pan.offset[1] + right * view[4] + up * view[5],
    z: pan.offset[2] + right * view[8] + up * view[9],
  };
}

/**
 * Applies a share of the pending turn and zoom and the slow circling, then rebuilds the matrices.
 * A held arrow adds two e-folds of distance a second to the pending zoom.
 */
export function updateCamera(camera: Camera, seconds: number, aspect: number) {
  if (camera.placing) seconds = 0;
  const share = 1 - 0.95 ** (60 * seconds);
  const { orbit, spin } = camera;
  const previous = orbit[0] / camera.magnification;
  advanceZoom(camera, seconds);
  spin.zoom += 2 * camera.zooming * seconds;
  // Apply 95% of a wheel scroll in a quarter second at any frame rate.
  const wheel = spin.wheel * (1 - Math.exp(-12 * seconds));
  spin.wheel -= wheel;
  orbit[0] = Math.min(Math.max(orbit[0] * Math.exp(spin.zoom * share + wheel), nearest), farthest);
  orbit[1] += spin.theta * share - 0.0314 * seconds;
  orbit[2] += spin.phi * share;
  spin.theta -= spin.theta * share;
  spin.phi -= spin.phi * share;
  spin.zoom -= spin.zoom * share;
  spherical.makeSafe(orbit, orbit);

  // Turns from the way the camera looks, then moves the target to the distance in front of it.
  // Built from a direction rather than from the eye less the target, so the camera can close to a
  // black hole's size where the two differ by less than their rounding
  spherical.toVec3(camera.back, [1, orbit[1], orbit[2]]);
  mat4.lookAt(camera.view, camera.back, [0, 0, 0], up);
  const [x, y, z] = camera.target;
  const { view } = camera;
  for (let row = 0; row < 3; row++) {
    view[12 + row] = -(view[row] * x + view[4 + row] * y + view[8 + row] * z);
  }
  view[14] -= orbit[0];
  camera.magnification = magnification(orbit[0]);
  // Ease the glints through the change in log scale without slowing the camera.
  const distance = orbit[0] / camera.magnification;
  camera.shimmerLag = (camera.shimmerLag + Math.log(distance / previous)) * Math.exp(-10 * seconds);
  // Keep passing stars in view inside the last parsec.
  mat4.perspectiveZO(
    camera.projection,
    camera.fov,
    aspect,
    Math.min(0.0001, 0.01 * orbit[0]),
    5000
  );
}
