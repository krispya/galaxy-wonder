import type { ZodError } from 'zod';
import { closeUp, facts, legend } from './describe';
import { gasSpanKpc, holeParts, speeds } from './limits';
import { action, metrics, query, type Command } from './protocol';
import { readyStops, standardTour } from './tour';

// Most chats can open an address but cannot send a POST. Every command therefore has an
// address too, and each reply lists the ones worth opening next.

type Structured = Exclude<Command, string>;

/** The end of an address, such as setView?target=halo. */
export function address(value: Command) {
  if (typeof value === 'string') return value;
  const { name, args } =
    'action' in value
      ? { name: value.action, args: { ...value, action: undefined } }
      : { name: value.query, args: { ...value, query: undefined } };
  const params = Object.entries(args)
    .filter(([, arg]) => arg !== undefined)
    .map(([key, arg]) => {
      const text = key === 'stops' ? JSON.stringify(arg) : String(arg);
      return key + '=' + encodeURIComponent(text).replaceAll('%2C', ',');
    });
  return params.length ? name + '?' + params.join('&') : name;
}

function read(key: string, text: string) {
  if (['label', 'caption', 'title'].includes(key)) return text;
  if (key === 'stops')
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  if (key === 'fields') return text.split(',');
  if (key === 'offset') return text.split(',').map((part) => (part.trim() ? Number(part) : NaN));
  if (text === 'true' || text === 'false') return text === 'true';
  return text.trim() && !Number.isNaN(Number(text)) ? Number(text) : text;
}

/** Read a command back out of an address, under the same rules as a POST. */
export function readAddress(name: string, params: URLSearchParams) {
  const args: Record<string, unknown> = {};
  for (const [key, text] of params) {
    if (key in args || key === 'action' || key === 'query')
      return { error: 'Use each value once.' };
    args[key] = read(key, text);
  }
  const plain = query.safeParse(name);
  if (plain.success) return { command: plain.data };
  const parsed =
    name === 'metrics'
      ? metrics.safeParse({ ...args, query: name })
      : action.safeParse({ ...args, action: name });
  if (parsed.success) return { command: parsed.data };
  return { error: explain(parsed.error) };
}

/** Say what to correct. Stops count from one, as they do on screen. */
export function explain({ issues }: ZodError) {
  const reasons = issues.map(({ path, message }) => {
    const [key, index, ...rest] = path;
    if (key === 'action') return 'Unknown action.';
    if (key === 'stops' && typeof index === 'number')
      return ['Stop ' + (index + 1), ...(rest.length ? [rest.at(-1)] : []), message].join(': ');
    return [...path.slice(0, 1), message].join(': ');
  });
  return [...new Set(reasons)].join(' ');
}

/** What a reply may say about the galaxy. Tabs from older deployments leave parts out. */
export type Observation = {
  elapsed?: number;
  speed?: number;
  cursor?: number;
  units?: object;
  samples?: unknown[];
  blackHoles?: {
    id: number;
    mass: number;
    gravitationalRadius: number;
    eddingtonRatio?: number;
    nuclearMass?: number;
  }[];
  measurements?: {
    gasCount: number;
    darkMatterCount: number;
    starCount?: number;
    gasMass?: number;
    hotGasMass?: number;
    metallicity?: number | null;
    stellarMass?: number;
    meanStellarAgeMyr?: number | null;
    formationRate?: number;
    darkMatterMass?: number;
    blackHoleMass?: number;
    stellarRadius90?: number;
    gasRadius90?: number;
    darkMatterRadius90?: number;
    stellarThickness?: number | null;
    gasThickness?: number | null;
  };
  stellarFeedback?: { recent?: { supernovaePerMyr?: number } | null };
  camera?: {
    focusId: number;
    spanKpc: number;
    minSpanKpc: number;
    maxSpanKpc: number;
    darkMatterVisible: boolean;
    tabVisible?: boolean;
    transitionNote?: string;
    tiltDegrees?: number;
    diskInclination?: number | null;
    highlights?: { target: string; label?: string }[];
    /** The stop on screen or paused at, and the titles of them all. */
    tour?: {
      title: string;
      number: number;
      stops: string[];
      leading?: boolean;
      caption?: string;
    } | null;
  };
};

/** The rules, given once per session. The aim is one address per answer. */
export const howTo =
  'Answer from facts when they are enough. To show something, open the one address in next whose name fits, the same way you opened this one. That is the whole action: it changes the user’s screen at once. Its reply describes the picture, so answer straight after it. On a tour, take one stop per message, so the user has time to look. Only facts and next from the latest reply are current. You may edit the values in an address: spanKpc, tiltDegrees (0 from above, 90 edge-on), speed (' +
  speeds.join(', ') +
  '), mass (solar masses), offset (x,y,z in kpc), or add label= with your own words to a ring or a part. An edited address counts as new. The same one never acts twice.';

const partLinks: Record<(typeof holeParts)[number], string> = {
  shadow: 'the shadow, the black circle',
  photonRing: 'the photon ring',
  innerEdge: 'the innermost stable orbit',
  disk: 'the accretion disk',
  farSide: 'the arch of light over the black hole',
  brightSide: 'the brighter side of the disk',
};

/** Name a step by where it leads. A chat that wants the gas opens the name with the gas in it. */
function goOn(stops: string[], number: number, kind = '') {
  return 'Open stop ' + (number + 1) + ' of the ' + kind + 'tour, ' + stops[number];
}

/** A tour should answer this user, so show how to write one before offering the standard one. */
function planTour(base: string) {
  const stops = [
    {
      title: 'No way out',
      view: { action: 'highlight', target: 'shadow', caption: 'Light aimed at this circle falls in.' },
    },
    {
      title: 'Where stars are born',
      view: { action: 'setView', target: 'gas', spanKpc: gasSpanKpc, caption: 'Blue gas is cool enough to sink.' },
    },
  ];
  return [
    'Lead one that follows what they asked about. Each “Lead them to” link shows one stop with a card. Choose the best place to begin and open it now. Tell them about it in words that suit them, then offer the stop you would show next, one per message.',
    'Fit it to the stage in facts. Show what has formed, and say what is still to come. If they would rather see that, offer to speed up time first.',
    'If you can write addresses yourself, you can instead send a whole tour with your own captions, using this one with your own stops in place of these two: ' +
      base +
      '/do/' +
      Date.now().toString(36) +
      '/startTour?stops=' +
      JSON.stringify(stops),
    'highlight takes a target of stars, gas, darkMatter, blackHole, anatomy (every part of a black hole), ' +
      holeParts.join(', ') +
      '. setView takes a target of galaxy, gas or halo, with spanKpc and tiltDegrees if you like.',
    'If they have nothing in mind, start the standard tour.',
  ];
}

/** Name an address for each thing a user is likely to ask for, so one is enough to answer. */
export function links(base: string, seen: Observation = {}, start = false) {
  // A new number in every reply keeps a chat from answering out of its cache.
  const step = Date.now().toString(36);
  const next: Record<string, string> = {};
  function add(name: string, value: Command) {
    next[name] = base + '/do/' + step + '/' + address(value);
  }
  const { camera, blackHoles = [], measurements } = seen;
  // Between messages a chat may only have an old copy of a page to go by. Name every step from
  // here on, so any copy will do.
  function addStops(stops: string[], number: number, kind?: string) {
    for (let after = number; after < stops.length; after++)
      add(goOn(stops, after, kind), { action: 'tour', stop: 'next', after });
  }
  // Some chats must not put words of their own in an address. They lead with ready-made stops.
  function addReady(visited: string[] = []) {
    for (const [name, { title, ready }] of Object.entries(readyStops))
      if (!visited.includes(title) && ready(seen))
        add('Lead them to: ' + title, { action: 'tour', stop: name as keyof typeof readyStops });
  }
  if (camera?.tour) {
    addStops(camera.tour.stops, camera.tour.number);
    if (camera.tour.leading) addReady(camera.tour.stops);
    if (camera.tour.number > 1) add('Back one stop', { action: 'tour', stop: 'back' });
    add('End the tour', { action: 'tour', stop: 'end' });
  }
  if (camera) {
    const rings = camera.highlights !== undefined;
    const shot = rings ? { highlight: true as const } : {};
    add('Show the whole galaxy', { action: 'setView', target: 'galaxy', ...shot });
    if (camera.tiltDegrees !== undefined) {
      add('Show whether the galaxy is flat or round, edge-on', {
        action: 'setView',
        target: 'galaxy',
        tiltDegrees: 90,
        ...shot,
      });
      add('Show the galaxy from above', {
        action: 'setView',
        target: 'galaxy',
        tiltDegrees: 0,
        ...shot,
      });
    }
    add('Show the gas', { action: 'setView', target: 'gas', spanKpc: gasSpanKpc });
    if (rings) add('Show how far the gas reaches', { action: 'setView', target: 'gas', ...shot });
    add('Show the dark matter halo', { action: 'setView', target: 'halo', ...shot });
    add((camera.darkMatterVisible ? 'Hide' : 'Show') + ' dark matter without moving', {
      action: 'setView',
      darkMatterVisible: !camera.darkMatterVisible,
    });
    if (rings) {
      const holes = blackHoles.slice(0, 4);
      for (const { id } of holes)
        add('Zoom in on black hole ' + id + ' and label its parts', {
          action: 'highlight',
          target: 'anatomy',
          id,
        });
      // From afar, offer only the two parts people ask for by name. Both zoom in by themselves.
      const close = closeUp(seen);
      for (const target of close ? holeParts : (['shadow', 'farSide'] as const))
        if (blackHoles.length)
          add((close ? 'Point to ' : 'Zoom in and point to ') + partLinks[target], {
            action: 'highlight',
            target,
            id: close?.id ?? camera.focusId,
          });
      for (const { id } of holes)
        add('Mark where black hole ' + id + ' is', { action: 'highlight', target: 'blackHole', id });
      // A new galaxy has no stars yet, and an edit can remove the rest.
      if (measurements?.stellarRadius90)
        add('Add a ring around the stars', { action: 'highlight', target: 'stars' });
      if (measurements?.gasRadius90)
        add('Add a ring around the gas', { action: 'highlight', target: 'gas' });
      if (measurements?.darkMatterRadius90)
        add('Add a ring around the dark matter', { action: 'highlight', target: 'darkMatter' });
      if (camera.highlights!.length)
        add('Remove all rings and labels', { action: 'highlight', target: 'none' });
    }
    for (const { id } of blackHoles.slice(0, 4))
      if (id !== camera.focusId) add('Center on black hole ' + id, { action: 'focus', id });
    for (const [name, factor] of [
      ['Zoom in', 1 / 3],
      ['Zoom out', 3],
    ] as const) {
      const spanKpc = Number((camera.spanKpc * factor).toPrecision(2));
      if (spanKpc > camera.minSpanKpc && spanKpc < camera.maxSpanKpc)
        add(name, { action: 'setView', spanKpc });
    }
  }
  // Tabs that can give a tour say where it is, or null before it starts.
  if (camera?.tour === null) {
    add('Start the standard tour', { action: 'startTour' });
    if (start) {
      addStops(standardTour(seen).map(({ title }) => title), 1, 'standard ');
      addReady();
    }
  }
  if (seen.speed !== undefined && !seen.samples) {
    const { speed } = seen;
    if (speed) add('Pause', { action: 'setSpeed', speed: 0 });
    const slower = speed && ([5, 1, 0.25] as const).find((other) => other < speed);
    const faster = speed ? ([1, 5, 25] as const).find((other) => other > speed) : 1;
    if (slower) add('Slow down to ' + slower + ' Myr per second', { action: 'setSpeed', speed: slower });
    if (faster)
      add((speed ? 'Speed up to ' : 'Run at ') + faster + ' Myr per second', {
        action: 'setSpeed',
        speed: faster,
      });
  }
  if (measurements) {
    add('Add a million-sun black hole in orbit', {
      action: 'spawnBlackHole',
      mass: 1e6,
      offset: [3, 0, 0],
    });
    add('Drop a billion-sun black hole toward the center', {
      action: 'spawnBlackHole',
      mass: 1e9,
      offset: [5, 0, 0],
      infall: true,
    });
    if (measurements.gasCount) add('Remove all gas', { action: 'setParticles', gas: 0 });
    if (measurements.darkMatterCount)
      add('Remove all dark matter', { action: 'setParticles', darkMatter: 0 });
    // Stars take their particles from the gas, so a low gas count alone means little.
    if (!measurements.gasCount || !measurements.darkMatterCount)
      add('Restore the usual gas and dark matter', {
        action: 'setParticles',
        gas: 40000,
        darkMatter: 40000,
      });
  }
  add('Read every raw measurement', 'state');
  if (seen.samples && seen.units) {
    const fields = Object.keys(seen.units) as Extract<Structured, { query: string }>['fields'];
    add('Read newer samples', { query: 'metrics', fields, after: seen.cursor });
  } else
    add('Read the history of star formation', {
      query: 'metrics',
      fields: ['formationRate', 'supernovaePerMyr', 'gasMass', 'stellarMass'],
      after: 0,
    });
  return next;
}

/** Tell a chat that its change is on screen, so it answers without a second look. */
function outcome({ camera }: Observation) {
  if (camera?.tabVisible === false)
    return 'Set, but the tab is in the background. Ask the user to switch back to it to see this. There is no need to check again.';
  return camera?.transitionNote ?? 'Done. It is on the user’s screen now.';
}

/** Coach a chat through a tour. A page of links acts at once, so it has to wait between stops. */
function guide({ camera }: Observation) {
  if (!camera?.tour) return;
  const { title, number, stops, leading, caption } = camera.tour;
  if (leading && number === stops.length) {
    const offer =
      'End your message by offering the one stop you would show next, from the “Lead them to” links: Say “show me …”. When they agree, or just say next, open its link. If the story is told, ask what they would like to see instead.';
    if (!caption)
      return ['Your tour is paused at stop ' + number + ', ' + title + '. Answer the user. ' + offer];
    return [
      'You are leading a tour. This is stop ' + number + ', ' + title + '. The caption on screen reads: “' + caption + '”',
      'Tell the user more in two or three sentences of your own that follow from their question, with what to look for. ' + offer + ' Then wait.',
    ];
  }
  const place = 'stop ' + number + ' of ' + stops.length + ', ' + title;
  // A bare “next” lets a chat carry on from memory. Asking to open something makes it open a link.
  const onward = number < stops.length && {
    offer:
      'End your message with: Say “open stop ' + (number + 1) + '” to go on to “' + stops[number] + '”.',
    link: 'open the link “' + goOn(stops, number) + '”',
  };
  if (!caption)
    return [
      'The tour is paused at ' + place + '. Answer the user. ' + (onward ? onward.offer : 'It was the last stop.'),
      ...(onward ? ['When they say that, or just next, ' + onward.link + '.'] : []),
    ];
  return [
    'You are giving a tour. This is ' + place + '. The caption on screen reads: “' + caption + '”',
    'Tell the user more in two or three sentences of your own, with what to look for. ' +
      (onward
        ? onward.offer + ' Then wait. They can also press Next on the screen.'
        : 'This is the last stop, so ask what they would like to see again or change.'),
    ...(onward ? ['If you have already told them and they want to go on, ' + onward.link + ' now.'] : []),
  ];
}

type Reply = Observation & { error?: string; note?: string; spawned?: number };

/** What to say once the tab is gone. Its addresses no longer work, so list none. */
export function ended(reason: string) {
  return {
    error: reason,
    tellTheUser:
      'This link no longer reaches a galaxy. A link lasts one hour, or until the tab closes, reloads or stops sharing. Open the Agent tab in Galaxy Wonder and choose Copy prompt for a fresh one.',
  };
}

/** A reply to a chat that opened an address. What it needs to answer comes first. */
export function reply(base: string, body: Reply, acted: boolean) {
  const { error, note, spawned } = body;
  const done = acted && !error && !note ? outcome(body) : undefined;
  return {
    ...(error && { error, howTo }),
    ...(note && { note }),
    ...(done && { done }),
    ...(spawned && { spawned }),
    ...(body.camera?.tour && { tour: guide(body) }),
    facts: facts(body),
    onScreen: legend(body),
    ...(!acted && body.camera?.tour === null && { ifTheyWantATour: planTour(base) }),
    next: links(base, body, !acted),
  };
}
