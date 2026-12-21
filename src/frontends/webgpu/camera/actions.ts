import { createActions, R } from 'koota';
import type { Command } from '../../../agent/protocol';
import { BlackHole } from '../../../black-holes/traits';
import { Measurements } from '../../../measurements/traits';
import { spriteActions } from '../actions';
import { distanceForSpan, zoomDistance } from './projection';
import { CameraControls } from './traits';
import { aspectRatio } from './viewport';

function aimZoom(input: CameraControls, distance: number, scrubbing = false) {
  input.wheel = input.zooming = 0;
  if (input.zoom?.distance !== distance || input.zoom.scrubbing !== scrubbing)
    input.zoom = { distance, scrubbing };
}

export const cameraActions = createActions((world) => ({
  focus: (id: number) => {
    world.get(CameraControls)!.focusId = id;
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
  },

  /** Horizontal and vertical orbit angles in radians. */
  turn: (theta: number, phi: number) => {
    const input = world.get(CameraControls)!;
    input.theta += theta;
    input.phi += phi;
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

  /** Frame the currently displayed sample once. Only change the view after validating it. */
  setView: (command: Extract<Command, { action: 'setView' }>) => {
    const { target, darkMatterVisible } = command;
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
    if (target || darkMatterVisible !== undefined)
      spriteActions(world).setDarkMatter(darkMatterVisible ?? target === 'halo');
  },
}));
