import { shapeName, words } from './describe';
import { gasSpanKpc, type tourStops } from './limits';
import type { Observation } from './links';
import type { Command } from './protocol';

type View = Extract<Command, { action: 'setView' | 'highlight' }>;

export type Stop = {
  title: string;
  show: (seen: Observation) => View;
  /** Words for the screen, short enough to read while the camera moves. */
  caption: (seen: Observation) => string;
};

type ReadyStop = Stop & {
  /** Whether the galaxy has this to show yet. */
  ready: (seen: Observation) => boolean;
};

function primary({ blackHoles = [] }: Observation) {
  return blackHoles[0];
}

const hasGas = ({ measurements: m }: Observation) => !!m?.gasMass;
const hasStars = ({ measurements: m }: Observation) => !!m?.stellarMass;
const hasHole = (seen: Observation) => !!primary(seen);

/** Frame the stars, or before there are any, the gas in the middle where they will form. */
function stars(tiltDegrees: number) {
  return ({ measurements: m }: Observation): View => ({
    action: 'setView',
    target: 'galaxy',
    tiltDegrees,
    ...(m?.stellarRadius90 ? { highlight: true } : { spanKpc: 10 }),
  });
}

function part(target: Extract<View, { action: 'highlight' }>['target']) {
  return (seen: Observation): View => ({ action: 'highlight', target, id: primary(seen)?.id ?? 1 });
}

export const readyStops: Record<(typeof tourStops)[number], ReadyStop> = {
  halo: {
    title: 'The dark matter halo',
    ready: ({ measurements: m }) => !!m?.darkMatterMass,
    show: () => ({ action: 'setView', target: 'halo', highlight: true }),
    caption: ({ measurements: m }) => {
      if (!m?.darkMatterMass) return 'This galaxy has no dark matter right now, so there is no halo to see.';
      const normal = (m.gasMass ?? 0) + (m.stellarMass ?? 0);
      return (
        'The galaxy sits inside ' +
        words.format(m.darkMatterMass) +
        ' suns of dark matter' +
        (normal ? ', ' + (m.darkMatterMass / normal).toFixed(1) + ' times all its gas and stars' : '') +
        '. Its gravity holds everything together. It is invisible in reality, so here it is blue.'
      );
    },
  },
  gas: {
    title: 'The gas',
    ready: hasGas,
    // Its full reach is so thin that it looks empty, so frame the part that shows.
    show: () => ({ action: 'setView', target: 'gas', spanKpc: gasSpanKpc }),
    caption: ({ measurements: m }) =>
      m?.gasMass
        ? words.format(m.gasMass) +
          ' suns of gas, the raw material for stars. Blue gas has cooled and can sink inward. Amber gas is still too hot to settle. Most of it lies far beyond this view, too thin to see.'
        : 'There is no gas right now, so no new stars can form.',
  },
  fallingGas: {
    title: 'Gas falling in',
    ready: hasGas,
    show: () => ({ action: 'setView', target: 'gas', spanKpc: 8, tiltDegrees: 60 }),
    caption: ({ measurements: m }) => {
      if (!m?.gasMass) return 'There is no gas right now, so nothing is falling in.';
      const falling = 'Gas glows its heat away, cools and sinks toward the middle. ';
      return m.stellarMass
        ? falling + 'Where enough gathers, its own gravity pulls it together into stars.'
        : 'There are no stars yet. ' + falling + 'Once enough has gathered, the first ones will light up here.';
    },
  },
  stars: {
    title: 'The stars',
    ready: hasStars,
    show: stars(25),
    caption: ({ measurements: m }) =>
      m?.stellarMass
        ? words.format(m.stellarMass) +
          ' suns of stars so far. Each point is a whole star cluster. Young ones shine blue-white and old ones orange.'
        : 'No stars yet. Gas is still cooling and falling toward the middle, where the first ones will light up.',
  },
  newStars: {
    title: 'New stars',
    ready: ({ measurements: m }) => !!m?.formationRate,
    show: stars(25),
    caption: ({ measurements: m }) => {
      if (m?.formationRate)
        return (
          'About ' +
          words.format(m.formationRate / 1e6) +
          ' suns of new stars form here each year. The youngest shine blue-white, because their biggest stars are also the hottest.'
        );
      return m?.stellarMass
        ? 'No stars are forming right now. The ones here are aging from blue-white to orange.'
        : 'No stars yet. Gas has to cool and gather in the middle before the first ones light up.';
    },
  },
  above: {
    title: 'Seen from above',
    ready: hasStars,
    show: stars(0),
    caption: () =>
      'From above, you look down on the galaxy as it turns. Moving around the middle is what keeps stars and gas from falling straight in.',
  },
  side: {
    title: 'Seen from the side',
    ready: hasStars,
    show: stars(90),
    caption: ({ measurements: m }) =>
      m?.stellarMass && m.stellarThickness != null
        ? 'From the side, the stars form ' +
          shapeName(m.stellarThickness) +
          '. Gas that cools keeps its spin, so it settles into a disk and the stars born in it do too.'
        : 'From the side, the gas is still round. As it cools it keeps its spin, which can flatten it into a disk.',
  },
  blackHole: {
    title: 'The black hole',
    ready: hasHole,
    show: part('anatomy'),
    caption: (seen) => {
      const hole = primary(seen);
      return (
        'At the center is a black hole' +
        (hole ? ' of ' + words.format(hole.mass) + ' suns' : '') +
        '. The black circle is its shadow, where light falls in. The glow is gas spiraling toward it.'
      );
    },
  },
  disk: {
    title: 'The swirling disk',
    ready: hasHole,
    show: part('disk'),
    caption: () =>
      'Falling gas rarely drops straight in. It circles in this disk, rubbing against itself until it glows, and spirals closer and closer.',
  },
  innerEdge: {
    title: 'The last safe orbit',
    ready: hasHole,
    show: part('innerEdge'),
    caption: () =>
      'Farther out than this, gas can keep circling. Closer in, no orbit holds, so anything that drifts across plunges in.',
  },
  shadow: {
    title: 'The shadow',
    ready: hasHole,
    show: part('shadow'),
    caption: () =>
      'Light aimed at this dark circle falls in, so none of it reaches us. The true edge, the horizon, is hidden inside, about 2.6 times smaller.',
  },
  photonRing: {
    title: 'The ring of light',
    ready: hasHole,
    show: part('photonRing'),
    caption: () =>
      'At the edge of the shadow, light has looped around the black hole before reaching us. It piles up into this thin ring.',
  },
  brightSide: {
    title: 'The brighter side',
    ready: hasHole,
    show: part('brightSide'),
    caption: () =>
      'Gas on this side races toward us at a good part of the speed of light, which makes it look brighter. The other side moves away and looks dimmer.',
  },
  arch: {
    title: 'Light from behind',
    ready: hasHole,
    show: part('farSide'),
    caption: () =>
      'This arch is the back of the disk, which the black hole should hide. Its gravity bends the light up and over, so we see behind it.',
  },
};

/**
 * For a user with nothing particular in mind: a trip inward, from the widest thing to the smallest.
 * Before there are stars it stops where the first ones will form.
 */
export function standardTour(seen: Observation) {
  const middle = hasStars(seen) ? (['stars', 'side'] as const) : (['fallingGas'] as const);
  return (['halo', 'gas', ...middle, 'blackHole', 'arch'] as const)
    .map((name) => readyStops[name])
    .filter(({ ready }) => ready(seen));
}
