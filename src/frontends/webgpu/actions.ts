import { createActions, getEntityId, Not, R, Self, type World } from 'koota';
import type { Command } from '../../agent/protocol';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Measurements } from '../../measurements/traits';
import { aimZoom, distanceForSpan, zoomDistance } from './camera';
import { OrbitCamera, Sprite, WebGPURenderer } from './traits';

/** New samples need stable keys before the next snapshot, even when time is paused. */
export function attachSprites(world: World) {
  const added = world.query(Position, Not(Sprite));
  if (!added.length) return;
  added.select(Self).each((entity) => {
    entity.add(Sprite({ key: getEntityId(entity) }));
  });
}

export const spriteActions = createActions((world) => ({
  attach: () => attachSprites(world),

  setDarkMatter: (visible: boolean) => {
    world.get(WebGPURenderer)!.layers.darkMatter.visible = visible;
  },
}));

export const cameraActions = createActions((world) => ({
  /** Cycle in label order, including offscreen holes and skipping merged ones. */
  cycleFocus: (direction: -1 | 1) => {
    const camera = world.get(OrbitCamera)!.controls;
    const ids: number[] = [];
    world.query(R(BlackHole)).each(({ id }) => ids.push(id));
    if (ids.length < 2) return;
    ids.sort((a, b) => a - b);
    const current = ids.indexOf(camera.focusId);
    camera.focusId = ids[(current + direction + ids.length) % ids.length];
  },

  /** Horizontal and vertical orbit angles in radians. */
  turn: (theta: number, phi: number) => {
    const input = world.get(OrbitCamera)!.controls;
    input.theta += theta;
    input.phi += phi;
  },

  /** A change in the logarithm of the viewing distance. Reversing cancels the previous zoom. */
  zoom: (amount: number) => {
    const camera = world.get(OrbitCamera)!.controls;
    camera.zoom = undefined;
    if (camera.wheel * amount < 0) camera.wheel = 0;
    camera.wheel += amount;
  },

  setZoomDirection: (direction: number) => {
    const camera = world.get(OrbitCamera)!.controls;
    if (direction) camera.zoom = undefined;
    camera.zooming = direction;
  },

  scrubZoom: (level: number) =>
    aimZoom(world.get(OrbitCamera)!.controls, zoomDistance(level), true),
  zoomTo: (level: number) => aimZoom(world.get(OrbitCamera)!.controls, zoomDistance(level)),

  /** Frame the currently displayed sample once. Only change the view after validating it. */
  setView: (command: Extract<Command, { action: 'setView' }>, aspect: number) => {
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
      const distance = distanceForSpan(spanKpc, aspect);
      if (distance === undefined)
        return 'Outside the camera range. Check camera.minSpanKpc and camera.maxSpanKpc.';
      aimZoom(world.get(OrbitCamera)!.controls, distance);
    }
    if (target) world.get(OrbitCamera)!.controls.focusId = 1;
    if (target || darkMatterVisible !== undefined)
      spriteActions(world).setDarkMatter(darkMatterVisible ?? target === 'halo');
  },
}));
