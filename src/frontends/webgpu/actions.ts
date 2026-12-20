import { createActions, getEntityId, Not, R, Self, type World } from 'koota';
import type { Command } from '../../agent/protocol';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Measurements } from '../../measurements/traits';
import { distanceForSpan, zoomDistance } from './camera';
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

function aimZoom(world: World, distance: number) {
  const camera = world.get(OrbitCamera)!;
  camera.spin.zoom = camera.spin.wheel = camera.zooming = 0;
  camera.zoomTarget = distance;
}

export const cameraActions = createActions((world) => ({
  /** Cycle in label order, including offscreen holes and skipping merged ones. */
  cycleFocus: (direction: -1 | 1) => {
    const camera = world.get(OrbitCamera)!;
    const ids: number[] = [];
    world.query(R(BlackHole)).each(({ id }) => ids.push(id));
    if (ids.length < 2) return;
    ids.sort((a, b) => a - b);
    const current = ids.indexOf(camera.focusId);
    camera.focusId = ids[(current + direction + ids.length) % ids.length];
  },

  /** Horizontal and vertical orbit angles in radians. */
  turn: (theta: number, phi: number) => {
    const { spin } = world.get(OrbitCamera)!;
    spin.theta += theta;
    spin.phi += phi;
  },

  /** A change in the logarithm of the viewing distance. Reversing cancels the previous zoom. */
  zoom: (amount: number) => {
    const camera = world.get(OrbitCamera)!;
    camera.zoomTarget = undefined;
    const { spin } = camera;
    if (spin.wheel * amount < 0) spin.wheel = 0;
    spin.wheel += amount;
  },

  setZoomDirection: (direction: number) => {
    const camera = world.get(OrbitCamera)!;
    if (direction) camera.zoomTarget = undefined;
    camera.zooming = direction;
  },

  /** Follow the finger directly while the ruler is being dragged. */
  scrubZoom: (level: number) => {
    world.get(OrbitCamera)!.zoomLevel = level;
  },

  zoomTo: (level: number) => aimZoom(world, zoomDistance(level)),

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
      aimZoom(world, distance);
    }
    if (target) world.get(OrbitCamera)!.focusId = 1;
    if (target || darkMatterVisible !== undefined)
      spriteActions(world).setDarkMatter(darkMatterVisible ?? (target === 'halo'));
  },
}));
