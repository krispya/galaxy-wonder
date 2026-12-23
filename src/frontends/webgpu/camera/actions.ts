import { createActions, R } from 'koota';
import type { Vec3 } from 'math';
import type { Command } from '../../../agent/protocol';
import { BlackHole } from '../../../black-holes/traits';
import { Measurements } from '../../../measurements/traits';
import { spriteActions } from '../actions';
import { distanceForSpan, zoomDistance } from './projection';
import { CameraControls, OrbitCamera } from './traits';
import { aspectRatio } from './viewport';

const degrees = 180 / Math.PI;

function aimZoom(input: CameraControls, distance: number, scrubbing = false) {
  input.wheel = input.zooming = 0;
  if (input.zoom?.distance !== distance || input.zoom.scrubbing !== scrubbing)
    input.zoom = { distance, scrubbing };
}

export const cameraActions = createActions((world) => ({
  focus: (id: number) => {
    const input = world.get(CameraControls)!;
    input.focusId = id;
    input.facing = undefined;
  },

  setPlacing: (active: boolean) => {
    world.get(CameraControls)!.placing = active;
  },

  /** Cycle in label order, including offscreen holes and skipping merged ones. */
  cycleFocus: (direction: -1 | 1) => {
    const input = world.get(CameraControls)!;
    const ids: number[] = [];
    world.query(R(BlackHole)).each(({ id }) => ids.push(id));
    if (ids.length < 2) return;
    ids.sort((a, b) => a - b);
    const current = ids.indexOf(input.focusId);
    input.focusId = ids[(current + direction + ids.length) % ids.length];
    input.facing = undefined;
  },

  /** Horizontal and vertical orbit angles in radians. */
  turn: (theta: number, phi: number) => {
    const input = world.get(CameraControls)!;
    input.theta += theta;
    input.phi += phi;
    input.facing = undefined;
  },

  /** A change in the logarithm of the viewing distance. Reversing cancels the previous zoom. */
  zoom: (amount: number) => {
    const input = world.get(CameraControls)!;
    input.zoom = undefined;
    if (input.wheel * amount < 0) input.wheel = 0;
    input.wheel += amount;
  },

  setZoomDirection: (direction: number) => {
    const input = world.get(CameraControls)!;
    if (direction) input.zoom = undefined;
    input.zooming = direction;
  },

  scrubZoom: (level: number) => aimZoom(world.get(CameraControls)!, zoomDistance(level), true),
  zoomTo: (level: number) => aimZoom(world.get(CameraControls)!, zoomDistance(level)),

  /** Keep the focused disk at an angle from its axis. Its axis swings as gas falls in. */
  followDisk: (inclination: number) => {
    world.get(CameraControls)!.facing = inclination;
  },

  /** View a disk at an angle from its axis, turned so that its far side is at the top. */
  faceDisk: (axis: Vec3, inclination: number) => {
    const input = world.get(CameraControls)!;
    const { orbit } = world.get(OrbitCamera)!;
    // Either face of the disk will do, so take the shortest move.
    const shots = [1, -1]
      .flatMap((up) => {
        const [x, y, z] = axis.map((value) => up * value);
        const lean = Math.acos(Math.max(-1, Math.min(1, y))) * degrees;
        const toward = Math.atan2(x, z) * degrees;
        return [
          { heading: toward, tilt: lean + inclination },
          { heading: toward + 180, tilt: inclination - lean },
        ];
      })
      .filter(({ tilt }) => tilt > 5 && tilt < 175);
    const cost = ({ heading, tilt }: (typeof shots)[number]) => {
      const around = heading - orbit[1] * degrees;
      return Math.abs(around - 360 * Math.round(around / 360)) + Math.abs(tilt - orbit[2] * degrees);
    };
    const [shot] = shots.sort((a, b) => cost(a) - cost(b));
    input.heading = shot.heading;
    input.tilt = shot.tilt;
  },

  /** Frame the currently displayed sample once. Only change the view after validating it. */
  setView: (command: Extract<Command, { action: 'setView' }>) => {
    const { target, darkMatterVisible, tiltDegrees } = command;
    let { spanKpc } = command;
    if (target && spanKpc === undefined) {
      const { stellarRadius90, darkMatterRadius90, gasRadius90 } = world.get(Measurements)!;
      const radius = {
        halo: darkMatterRadius90,
        galaxy: stellarRadius90 || gasRadius90,
        gas: gasRadius90,
      }[target];
      if (!radius) return 'No measurable ' + target + ' radius. Specify spanKpc instead.';
      // Leave room on both sides of the diameter, including perspective near the edge.
      spanKpc = 2.5 * radius;
    }
    if (spanKpc !== undefined) {
      const distance = distanceForSpan(spanKpc, aspectRatio(world));
      if (distance === undefined)
        return 'Outside the camera range. Check camera.minSpanKpc and camera.maxSpanKpc.';
      aimZoom(world.get(CameraControls)!, distance);
    }
    if (target) world.get(CameraControls)!.focusId = 1;
    if (tiltDegrees !== undefined) world.get(CameraControls)!.tilt = tiltDegrees;
    if (target || tiltDegrees !== undefined) world.get(CameraControls)!.facing = undefined;
    if (target || darkMatterVisible !== undefined)
      spriteActions(world).setDarkMatter(darkMatterVisible ?? target === 'halo');
  },
}));
