import type { World } from 'koota';
import { holeParts } from '../../agent/limits';
import type { Command } from '../../agent/protocol';
import { BlackHole } from '../../black-holes/traits';
import { Measurements } from '../../measurements/traits';
import { spriteActions } from './actions';
import { type HolePart, locateParts, partNames } from './anatomy';
import { cameraActions } from './camera/actions';
import { viewPosition } from './camera/projection';
import { OrbitCamera } from './camera/traits';
import { observeCamera } from './camera/viewport';
import { formatDistance } from './format';
import { Highlights, Marker } from './traits';

type Request = Extract<Command, { action: 'highlight' }>;
type Component = keyof typeof components;
export type Highlight = {
  target: Component | 'blackHole' | HolePart;
  id: number;
  radiusKpc?: number;
  label?: string;
};

const components = {
  stars: { name: 'stars', radius: 'stellarRadius90' },
  gas: { name: 'gas', radius: 'gasRadius90' },
  darkMatter: { name: 'dark matter', radius: 'darkMatterRadius90' },
} as const;

function isPart(target: Request['target']): target is HolePart {
  return target in partNames;
}

/** Rings follow the measured radius as the galaxy changes, unless the agent gave one. */
function describe(world: World, { target, id, radiusKpc, label }: Highlight) {
  if (target === 'blackHole') return { radius: radiusKpc, label: label ?? 'black hole #' + id };
  if (isPart(target)) return { label: label ?? partNames[target] };
  const { name, radius: key } = components[target];
  const radius = radiusKpc ?? world.get(Measurements)![key];
  const share = radiusKpc === undefined ? '90% of the ' + name : name;
  return { radius, label: label ?? share + ' within ' + formatDistance(radius) };
}

function findHole(world: World, id: number) {
  const holes = world.query(BlackHole, Marker).toArray();
  return holes.find((body) => body.get(BlackHole)!.id === id);
}

/** Say so when something has not formed yet, or an edit removed it. */
export function missing(world: World, { target, radiusKpc }: Request) {
  if (!(target in components) || radiusKpc) return;
  const { name, radius } = components[target as Component];
  if (world.get(Measurements)![radius]) return;
  const instead = target === 'stars' ? ' Show the gas they form from instead, or speed up time first.' : '';
  return 'The galaxy has no ' + name + ' to ring right now.' + instead;
}

/** Label something, or remove every label, and bring it into view. Returns why it could not. */
export function highlight(world: World, { target, id = 1, radiusKpc, label }: Request) {
  const placed = world.get(Highlights)!;
  if (target === 'none') {
    placed.length = 0;
    return;
  }
  function place(next: Highlight) {
    const same = placed.findIndex((other) => other.target === next.target && other.id === id);
    if (same === -1) placed.push(next);
    else placed[same] = next;
  }
  const camera = cameraActions(world);

  if (target === 'anatomy' || isPart(target)) {
    const hole = findHole(world, id)?.get(BlackHole);
    if (!hole?.gravitationalRadius) return 'That black hole is not on screen yet. Try again.';
    if (target === 'anatomy') for (const part of holeParts) place({ target: part, id });
    else {
      // Pointing to one part once they all have labels means that one, not all of them.
      if (holeParts.every((part) => placed.some((other) => other.target === part && other.id === id)))
        placed.splice(0, placed.length, ...placed.filter((other) => !isPart(other.target)));
      place({ target, id, label });
    }
    const { focusId, spanKpc, diskInclination } = observeCamera(world);
    const span = spanKpc / hole.gravitationalRadius;
    const needsAngle = target === 'farSide' || target === 'brightSide';
    // Leave a good close-up alone, so an agent can walk through the parts without moving the view.
    if (
      target !== 'anatomy' &&
      focusId === id &&
      span > 30 &&
      span < 150 &&
      (!needsAngle || diskInclination! > 60)
    )
      return;
    camera.focus(id);
    // Low over the disk, gravity lifts its far side into an arch and one side outshines the other.
    camera.followDisk(78);
    return camera.setView({ action: 'setView', spanKpc: 60 * hole.gravitationalRadius });
  }

  const absent = missing(world, { action: 'highlight', target, radiusKpc });
  if (absent) return absent;
  const ring = { target, id, radiusKpc, label };
  const { radius } = describe(world, ring);
  place(ring);
  if (target === 'darkMatter') spriteActions(world).setDarkMatter(true);
  const { spanKpc, maxSpanKpc } = observeCamera(world);
  if (radius && 2.1 * radius > spanKpc)
    return camera.setView({
      action: 'setView',
      spanKpc: Math.min(2.5 * radius, 0.99 * maxSpanKpc),
    });
}

/** Frame a target and ring it in one move, in place of whatever was labeled before. */
export function ringView(world: World, { target, label }: Extract<Command, { action: 'setView' }>) {
  const { stellarRadius90 } = world.get(Measurements)!;
  highlight(world, { action: 'highlight', target: 'none' });
  const framed = { halo: 'darkMatter', galaxy: stellarRadius90 ? 'stars' : 'gas', gas: 'gas' } as const;
  return highlight(world, { action: 'highlight', target: framed[target!], label });
}

/** What an agent is told about the labels in place. */
export function observeHighlights(world: World) {
  return (world.get(Highlights) ?? []).map((ring) => {
    const { radius, label } = describe(world, ring);
    return {
      target: ring.target,
      ...(!(ring.target in components) && { id: ring.id }),
      ...(radius && { radiusKpc: radius }),
      label,
    };
  });
}

type Point = { x: number; y: number };
type Projected = Point & {
  key: string;
  target: Highlight['target'];
  label: string;
  /** Diameter as a share of the screen's height. */
  size: number;
  visible: boolean;
  /** Keep the words clear of the black hole, and join them to the part with a line. */
  callout?: { center: Point; reach: number };
};

/** Where each label falls on the screen, in shares of its width and height. */
export function projectHighlights(world: World): Projected[] {
  const camera = world.get(OrbitCamera)!;
  const { projection } = camera;
  const located = new Map<number, ReturnType<typeof locateParts>>();
  return (world.get(Highlights) ?? []).flatMap((ring): Projected[] => {
    const body = findHole(world, ring.id);
    if (!body) return [];
    const { target, id } = ring;
    const { position } = body.get(Marker)!;
    const { radius = 0, label } = describe(world, ring);
    const key = target + id;

    if (isPart(target)) {
      if (!located.has(id)) {
        const { gravitationalRadius, diskAxis } = body.get(BlackHole)!;
        located.set(id, locateParts(camera, position, gravitationalRadius, diskAxis));
      }
      const hole = located.get(id);
      if (!hole) return [];
      const { center, reach, shadow } = hole;
      const callout = { center, reach };
      const pointer = { key, target, label, size: 0, visible: true, callout, ...hole.parts[target] };
      if (target !== 'shadow') return [pointer];
      const outline = { key: key + 'outline', target, label: '', size: shadow, visible: true };
      return [{ ...outline, ...center }, pointer];
    }

    const [x, y, z] = viewPosition(camera, ...position);
    // The outline of a sphere is wider than its middle. From inside, there is none.
    const depth = Math.sqrt(x * x + y * y + z * z - radius * radius);
    return [
      {
        key,
        target,
        label,
        x: (1 - (projection[0] * x) / z) / 2,
        y: (1 + (projection[5] * y) / z) / 2,
        size: (projection[5] * radius) / depth,
        visible: z < 0 && depth > 0,
      },
    ];
  });
}
