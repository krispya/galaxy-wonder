import type { Vec3 } from 'math';
import type { Camera } from './rig';

// The closest view is inside the shadow of even the first black hole.
export const nearest = 1e-12;
export const farthest = 2000;
export const halfHeight = Math.tan((25 * Math.PI) / 180);

export function zoomLevel(distance: number) {
  return Math.log(farthest / distance) / Math.log(farthest / nearest);
}

export function zoomDistance(level: number) {
  return farthest * (nearest / farthest) ** level;
}

// Narrow the lens from 200 pc down to a few AU to keep passing stars in view.
export function magnification(distance: number) {
  const focus = Math.min(1, Math.max(0, Math.log10(0.2 / distance) / 7));
  return 1 + 1.4 * focus * focus * (3 - 2 * focus);
}

export function spanAt(distance: number, aspect: number) {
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
