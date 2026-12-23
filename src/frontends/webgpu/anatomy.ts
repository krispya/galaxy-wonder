import { type Vec3, vec3 } from 'math';
import type { holeParts } from '../../agent/limits';
import { viewPosition } from './camera/projection';
import type { Camera } from './camera/rig';

export type HolePart = (typeof holeParts)[number];

// Lengths here are in GM / c², half the horizon's radius. Light aimed closer than this falls in,
// so the shadow looks 2.6 times wider than the horizon that casts it.
const shadowRadius = 3 * Math.sqrt(3);

export const partNames: Record<HolePart, string> = {
  shadow: 'shadow',
  photonRing: 'photon ring',
  innerEdge: 'innermost stable orbit',
  disk: 'accretion disk',
  farSide: 'far side of the disk, bent into view',
  brightSide: 'brighter side, turning toward us',
};

/** The angle from the hole at which the eye sees a ray that aims to pass it at a distance b. */
function angleOf(b: number, distance: number) {
  return Math.asin(Math.min(1, (b * Math.sqrt(1 - 2 / distance)) / distance));
}

/** Trace light back from the eye and return its radius after it has swept an angle around the
 * hole. The accretion disk's shader bends its rays by the same equation, u'' = 3u² - u. */
function radiusAfter(sweep: number, b: number, distance: number) {
  const steps = 200;
  const step = sweep / steps;
  let u = 1 / distance;
  let slope = Math.cos(angleOf(b, distance)) / b;
  for (let i = 0; i < steps; i++) {
    const half = slope + 0.5 * step * u * (3 * u - 1);
    u += step * half;
    if (u >= 0.5) return 0;
    if (u <= 0) return Infinity;
    slope = half + 0.5 * step * u * (3 * u - 1);
  }
  return 1 / u;
}

/** Aim at gas orbiting at a radius, on the side of the hole that a direction on screen points to. */
export function aimAt(radius: number, sweep: number, distance: number) {
  let low = 0.01;
  let high = 2 * radius + 10;
  for (let i = 0; i < 30; i++) {
    const b = (low + high) / 2;
    if (radiusAfter(sweep, b, distance) < radius) low = b;
    else high = b;
  }
  return (low + high) / 2;
}

/** Find where each part of a black hole appears on screen, after its gravity bends the light. */
export function locateParts(
  camera: Camera,
  position: Vec3,
  gravitationalRadius: number,
  diskAxis: Vec3
) {
  const { view, projection } = camera;
  const hole = viewPosition(camera, ...position);
  const length = vec3.length(hole);
  const distance = length / gravitationalRadius;
  // Too far to make out, or too close to fit.
  if (!(distance > 12 && distance < 600) || hole[2] >= 0) return;
  const eye: Vec3 = [-hole[0] / length, -hole[1] / length, -hole[2] / length];
  const [ax, ay, az] = diskAxis;
  const axis: Vec3 = [
    view[0] * ax + view[4] * ay + view[8] * az,
    view[1] * ax + view[5] * ay + view[9] * az,
    view[2] * ax + view[6] * ay + view[10] * az,
  ];
  const facing = vec3.dot(axis, eye);

  /** Flatten a direction onto the sky around the hole. */
  function across(x: number, y: number, z: number): Vec3 {
    const along = x * eye[0] + y * eye[1] + z * eye[2];
    const flat: Vec3 = [x - along * eye[0], y - along * eye[1], z - along * eye[2]];
    const size = vec3.length(flat);
    return size > 1e-3 ? [flat[0] / size, flat[1] / size, flat[2] / size] : across(0, 1, 0);
  }
  const above = facing < 0 ? -1 : 1;
  const far = across(above * axis[0], above * axis[1], above * axis[2]);
  // Gas orbits along axis × radius. It approaches where that points at the eye.
  const spinning = vec3.cross([0, 0, 0], eye, axis);
  const bright = across(spinning[0], spinning[1], spinning[2]);

  function project(side: Vec3, b: number) {
    const angle = angleOf(b, distance);
    const [x, y, z] = [0, 1, 2].map(
      (i) => -Math.cos(angle) * eye[i] + Math.sin(angle) * side[i]
    );
    return { x: (1 - (projection[0] * x) / z) / 2, y: (1 + (projection[5] * y) / z) / 2 };
  }
  function onDisk(side: Vec3, radius: number) {
    let sweep = Math.atan2(-facing, vec3.dot(axis, side));
    if (sweep <= 0) sweep += Math.PI;
    return project(side, aimAt(radius, Math.max(0.05, sweep), distance));
  }
  const parts: Record<HolePart, { x: number; y: number }> = {
    // Toward the arch, where the near half of the disk does not cross the shadow.
    shadow: project(far, 0.5 * shadowRadius),
    photonRing: project(across(0.6 - far[0], -far[1], -far[2]), 1.02 * shadowRadius),
    innerEdge: onDisk([-bright[0], -bright[1], -bright[2]], 6),
    disk: onDisk(across(1 - far[0], -far[1], -far[2]), 14),
    farSide: onDisk(far, 9),
    brightSide: onDisk(bright, 9),
  };
  return {
    parts,
    center: project(far, 0),
    // Shares of the screen's height: the shadow's diameter and the room to leave around it.
    shadow: projection[5] * Math.tan(angleOf(shadowRadius, distance)),
    reach: (projection[5] * Math.tan(angleOf(15, distance))) / 2,
  };
}
