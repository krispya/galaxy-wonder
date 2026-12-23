import type { World } from 'koota';
import type { Command } from '../../agent/protocol';
import { readyStops, standardTour, type Stop } from '../../agent/tour';
import { BlackHole } from '../../black-holes/traits';
import { Measurements } from '../../measurements/traits';
import { spriteActions } from './actions';
import { cameraActions } from './camera/actions';
import { observeCamera } from './camera/viewport';
import { highlight, missing, ringView } from './highlights';
import { Caption } from './traits';

type Request<Name> = Extract<Command, { action: Name }>;

/** An agent either sends its whole tour, or leads one by choosing each stop as it goes. */
export type Route = { stops: Stop[]; custom?: boolean; leading?: boolean };
/** The words on screen, and the place in the tour. A question in between pauses the tour there. */
export type Card = {
  text: string;
  title?: string;
  number?: number;
  of?: number;
  paused?: boolean;
  /** Nobody has chosen where to go after the last stop yet. */
  leading?: boolean;
};

function blackHoles(world: World) {
  const holes = world.query(BlackHole).toArray();
  return holes.map((body) => body.get(BlackHole)!).sort((a, b) => a.id - b.id);
}

/** What the captions and the choice of stops go by. */
function look(world: World) {
  return { measurements: world.get(Measurements)!, blackHoles: blackHoles(world) };
}

/** Set out on a tour an agent built, or on the standard one. Returns why it could not. */
export function startTour(world: World, { stops }: Request<'startTour'>) {
  const place = world.get(Caption)!;
  if (!stops) {
    const standard = standardTour(look(world));
    if (!standard.length) return 'There is nothing to show yet. Try again in a moment.';
    place.route = { stops: standard };
    return arrive(world, 1);
  }
  // Find a stop that cannot work now, while the agent can still replace it.
  const { minSpanKpc, maxSpanKpc } = observeCamera(world);
  const ids = blackHoles(world).map(({ id }) => id);
  for (const [i, { view }] of stops.entries()) {
    const at = 'Stop ' + (i + 1) + ': ';
    if (view.action === 'highlight' && view.id && !ids.includes(view.id))
      return at + 'There is no black hole ' + view.id + '. There is ' + ids.join(', ') + '.';
    const absent = view.action === 'highlight' && missing(world, view);
    if (absent) return at + absent;
    const span = view.action === 'setView' && view.spanKpc;
    if (span && (span < minSpanKpc || span > maxSpanKpc))
      return at + 'spanKpc must be from ' + minSpanKpc + ' to ' + maxSpanKpc + ' on this screen.';
  }
  place.route = {
    custom: true,
    stops: stops.map(({ title, view }) => ({
      title,
      show: () => view,
      caption: () => view.caption!,
    })),
  };
  return arrive(world, 1);
}

/** Move the tour. The page keeps the place, so a chat and the buttons on screen always agree. */
export function visit(world: World, { stop, caption, after }: Request<'tour'>) {
  const place = world.get(Caption)!;
  if (typeof stop === 'string' && stop in readyStops) {
    const chosen = readyStops[stop as keyof typeof readyStops];
    if (!place.route?.leading || !place.number) place.route = { stops: [], leading: true };
    const { stops } = place.route;
    if (!stops.includes(chosen)) stops.push(chosen);
    return arrive(world, stops.indexOf(chosen) + 1, caption);
  }
  place.route ??= { stops: standardTour(look(world)) };
  const last = place.route.stops.length;
  if (typeof stop === 'number' && stop > last) return 'This tour has ' + last + ' stops.';
  if (stop === 'end') return leave(world);
  const at = place.number ?? 0;
  if (stop === 'back') return arrive(world, Math.max(1, at - 1), caption);
  if (typeof stop === 'number') return arrive(world, stop, caption);
  // A chat can fall behind the buttons, or come back after the tour was closed.
  const behind = after !== undefined && at > after;
  const next = behind ? Math.min(at + 1, last) : Math.max(at, after ?? 0) + 1;
  if (next <= last) return arrive(world, next, caption);
  if (place.route.leading) return 'You are leading this tour. Name the stop to show next.';
  return leave(world);
}

/** End the tour, and leave the user where they are. */
function leave(world: World): undefined {
  highlight(world, { action: 'highlight', target: 'none' });
  Object.assign(world.get(Caption)!, { number: undefined, shown: undefined });
}

function arrive(world: World, number: number, text?: string) {
  const place = world.get(Caption)!;
  const { stops, custom, leading } = place.route!;
  const { title, show, caption } = stops[number - 1];
  const seen = look(world);
  // Start each stop from a clean view, so the order of an agent's stops cannot matter.
  highlight(world, { action: 'highlight', target: 'none' });
  spriteActions(world).setDarkMatter(false);
  place.number = number;
  place.shown = { number, of: stops.length, title, text: text ?? caption(seen), leading };
  const view = show(seen);
  const error =
    view.action === 'highlight'
      ? highlight(world, view)
      : (cameraActions(world).setView(view) ?? (view.highlight ? ringView(world, view) : undefined));
  // An edit can remove what a stop shows. Standard captions say so. An agent has to be told.
  if (error && custom) return 'Stop ' + number + ' is open, but its view did not work. ' + error;
}

/** Show an agent's own words with its view. A tour waits, with its buttons still on screen. */
export function narrate(world: World, text = '') {
  const place = world.get(Caption)!;
  const { number, route } = place;
  if (number)
    place.shown = {
      text,
      title: text ? undefined : 'Tour paused',
      number,
      of: route!.stops.length,
      paused: true,
      leading: route!.leading,
    };
  else place.shown = text ? { text } : undefined;
}

export function observeTour(world: World) {
  const { shown, number, route } = world.get(Caption) ?? {};
  if (!number) return null;
  const stops = route!.stops.map(({ title }) => title);
  return {
    title: stops[number - 1],
    number,
    stops,
    leading: route!.leading,
    caption: shown?.paused ? undefined : shown?.text,
  };
}
