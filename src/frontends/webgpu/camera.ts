import { BlendCurves, cameraState, hardLookAt, orbitFollow, targetPose } from '@pmndrs/klipp';
import { mat4, type Vec3, vec3 } from 'math';

// The closest view is inside the shadow of even the first black hole.
const nearest = 1e-12;
const farthest = 2000;
const halfHeight = Math.tan((25 * Math.PI) / 180);

// Avoid leaving a transition active for an extra frame from rounding 30 × 1/30.
function advance(elapsed: number, seconds: number) {
  const next = elapsed + seconds;
  return next >= 1 - 1e-9 ? 1 : next;
}

const degrees = 180 / Math.PI;
const body = orbitFollow.createParams({ radius: 1 });
type ZoomRequest = { distance: number; scrubbing: boolean };

/** Commands write only requests. The Klipp axes and the pose belong to the frame system. */
function createControls() {
  return {
    focusId: 1,
    placing: false,
    theta: 0,
    phi: 0,
    wheel: 0,
    zooming: 0,
    zoom: undefined as ZoomRequest | undefined,
  };
}

export type CameraControls = ReturnType<typeof createControls>;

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

/** Klipp works in a frame centered on the selected nucleus. Keep the origin separate
 * from the eye, since adding a horizon-scale offset to a galactic position loses precision. */
export function createCamera(distance = Math.hypot(12, 32), theta = 0, phi = Math.atan2(32, 12)) {
  const controls = createControls();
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

  function advanceOrbit(seconds: number) {
    const previous = radial.value;
    const goal = controls.zoom;
    if (active !== goal) {
      // Start a new shot at the last rendered distance, even halfway through another move.
      from = radial.value;
      elapsed = 0;
      if (!active?.scrubbing || !goal?.scrubbing) radial.setValue(from);
      active = goal;
    }

    horizontal.applyDelta(-controls.theta * degrees);
    vertical.applyDelta(-controls.phi * degrees);
    controls.theta = controls.phi = 0;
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
    orbit[1] = -horizontal.value / degrees;
    orbit[2] = (90 - vertical.value) / degrees;
    // Aim from a unit distance so even a sub-AU shot has a well-defined direction.
    vec3.scale(shot.position, shot.position, 1 / orbit[0]);
    hardLookAt.update(shot, origin.position);
  }

  advanceOrbit(0);
  shot.fov = 2 * Math.atan(halfHeight / magnification(distance)) * degrees;
  shot.far = 5000;
  const view = mat4.create();
  const projection = mat4.create();
  const target = vec3.create();
  return {
    controls,
    get focusId() {
      return controls.focusId;
    },
    get zoomTarget() {
      return controls.zoom;
    },
    get zoomLevel() {
      return zoomLevel(orbit[0]);
    },
    get orbit(): readonly [number, number, number] {
      return orbit;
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
    update(seconds: number, aspect: number) {
      const previous = orbit[0] / this.magnification;
      if (controls.placing) seconds = 0;
      if (seconds > 0) advanceOrbit(seconds);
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

export function aimZoom(input: CameraControls, distance: number, scrubbing = false) {
  input.wheel = input.zooming = 0;
  if (input.zoom?.distance !== distance || input.zoom.scrubbing !== scrubbing)
    input.zoom = { distance, scrubbing };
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
    if (!camera.controls.placing) pan.elapsed = advance(pan.elapsed, seconds);
    vec3.scale(pan.offset, pan.from, BlendCurves.easeInOut(1 - pan.elapsed));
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

/** The only path from a requested orbit to a rendered camera. */
export function updateCamera(camera: Camera, seconds: number, aspect: number) {
  camera.update(seconds, aspect);
}
