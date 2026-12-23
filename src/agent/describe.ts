import type { Observation } from './links';

// Say the galaxy in plain sentences with rounded, everyday units. A chat can repeat them as they
// are, where raw numbers would need another round of thought to convert and explain.

export const words = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  compactDisplay: 'long',
  maximumSignificantDigits: 3,
});
const kmPerKpc = 3.0857e16;
const kmPerAu = 1.496e8;
const sunWidthKm = 1.391e6;

export function distance(kpc: number) {
  return words.format(kpc) + ' kpc (' + words.format(kpc * 3261.6) + ' light-years)';
}

function percent(share: number) {
  return Number((100 * share).toPrecision(2)) + '%';
}

export function shapeName(thickness: number) {
  if (thickness < 0.2) return 'a thin disk, flat like a pancake';
  if (thickness < 0.5) return 'a thick, puffy disk';
  return thickness < 0.62 ? 'a slightly flattened ball' : 'a round ball';
}

/** Compare height with radius. Even a perfect ball reads 0.71, since its radius spans two axes. */
function shape(thickness: number) {
  return shapeName(thickness) + ' (thickness ' + thickness.toFixed(2) + ', where a pancake is under 0.2 and a perfect ball is 0.71)';
}

/** The transition in radiation.ts runs from 0.5% to 2.5% of the Eddington limit. */
function flow(eddingtonRatio: number) {
  if (eddingtonRatio > 0.025) return 'Well fed, so its gas forms a bright, thin disk.';
  if (eddingtonRatio > 0.005)
    return 'Lightly fed, so its gas is between a bright, thin disk and a dim, puffy flow.';
  return 'Starved, so its gas forms a dim, puffy flow instead of a bright, thin disk.';
}

/** New galaxies light their first stars at 45 to 55 Myr, then need about this many to look settled. */
const firstStarsMyr = 50;
const settledCount = 300;

function waitName(seconds: number) {
  return seconds < 100 ? Math.ceil(seconds) + ' seconds' : Math.round(seconds / 60) + ' minutes';
}

/**
 * Where the galaxy is in its life, so an agent knows what there is to show and what is still to
 * come. Go by what has formed, since an edit can change that at any age.
 */
export function stage({ elapsed, speed, measurements: m }: Observation) {
  if (m?.stellarMass === undefined) return;
  if (!m.stellarMass) {
    if (!m.gasMass) return 'Stage: no stars, and no gas to make them from.';
    const wait = firstStarsMyr - (elapsed ?? firstStarsMyr);
    return (
      'Stage: before the first stars. There are no stars, no stellar disk and no nucleus of stars to show yet, only gas, dark matter and a black hole. ' +
      (wait > 0
        ? 'The first stars usually light up near ' + firstStarsMyr + ' million years, ' +
          (speed
            ? 'about ' + waitName(wait / speed) + ' from now at this speed.'
            : 'once the clock runs again.')
        : 'The first ones should light up soon' + (speed ? '.' : ', once the clock runs again.'))
    );
  }
  if ((m.starCount ?? settledCount) < settledCount)
    return 'Stage: the first stars. A few young clusters shine near the middle. They have not settled yet, and usually form a clear disk by about 300 million years.';
  return (
    'Stage: a growing galaxy. Its stars form ' +
    (m.stellarThickness == null ? 'a settled group' : shapeName(m.stellarThickness)) +
    (m.formationRate ? ', and new ones keep lighting up.' : ', and no new ones are forming.')
  );
}

/** What is true of the galaxy now. Tabs from older deployments measure less. */
export function facts(seen: Observation) {
  const { elapsed, speed, measurements: m, stellarFeedback, blackHoles = [] } = seen;
  const said: string[] = [];
  if (elapsed !== undefined)
    said.push(
      'Elapsed time: ' +
        words.format(elapsed * 1e6) +
        ' years (' +
        Number(elapsed.toPrecision(4)) +
        ' Myr). ' +
        (speed ? 'Running at ' + words.format(speed * 1e6) + ' years per second.' : speed === 0 ? 'Paused.' : '')
    );
  const now = stage(seen);
  if (now) said.push(now);
  if (m?.gasMass !== undefined) {
    let gas = 'Gas: ' + words.format(m.gasMass) + ' suns.';
    if (m.gasRadius90) gas += ' 90% of it lies within ' + distance(m.gasRadius90) + '.';
    if (m.gasThickness != null)
      gas += ' As a whole it forms ' + shape(m.gasThickness) + '.';
    if (m.gasMass && m.hotGasMass !== undefined)
      gas += ' ' + percent(m.hotGasMass / m.gasMass) + ' is hotter than a million K.';
    if (m.gasMass && m.metallicity != null)
      gas += m.metallicity
        ? ' Metals make up ' + percent(m.metallicity) + ' of it, against 1.3% of the Sun.'
        : ' It has no metals yet, since only stars make them.';
    said.push(gas);
  }
  if (m?.stellarMass === 0) said.push('Stars: none have formed yet, so there is no stellar disk.');
  else if (m?.stellarMass) {
    let stars = 'Stars: ' + words.format(m.stellarMass) + ' suns';
    if (m.meanStellarAgeMyr != null)
      stars += ', ' + words.format(m.meanStellarAgeMyr * 1e6) + ' years old on average';
    stars += '.';
    if (m.stellarRadius90) stars += ' 90% of them lie within ' + distance(m.stellarRadius90) + '.';
    if (m.stellarThickness != null) {
      stars += ' They form ' + shape(m.stellarThickness) + '.';
      if ((m.starCount ?? 0) < settledCount) stars += ' Few have formed, so that shape is still settling.';
    }
    if (m.formationRate !== undefined)
      stars += ' New ones form at ' + words.format(m.formationRate / 1e6) + ' suns per year.';
    const explosions = stellarFeedback?.recent?.supernovaePerMyr;
    if (explosions)
      stars +=
        ' About ' +
        (explosions < 1e6
          ? 'one supernova every ' + words.format(Math.max(1, 1e6 / explosions)) + ' years.'
          : words.format(explosions / 1e6) + ' supernovae a year.');
    said.push(stars);
  }
  if (m?.darkMatterMass !== undefined) {
    const normal = (m.gasMass ?? 0) + (m.stellarMass ?? 0) + (m.blackHoleMass ?? 0);
    said.push(
      m.darkMatterMass
        ? 'Dark matter: ' +
            words.format(m.darkMatterMass) +
            ' suns, ' +
            (normal ? words.format(m.darkMatterMass / normal) + ' times everything else combined and ' : '') +
            percent(m.darkMatterMass / (m.darkMatterMass + normal)) +
            ' of all the mass.' +
            (m.darkMatterRadius90
              ? ' 90% of it lies within ' + distance(m.darkMatterRadius90) + '.'
              : '')
        : 'Dark matter: none.'
    );
  }
  for (const { id, mass, gravitationalRadius, eddingtonRatio, nuclearMass } of blackHoles.slice(0, 4)) {
    const horizon = 4 * gravitationalRadius * kmPerKpc;
    const shadow = 2 * Math.sqrt(27) * gravitationalRadius * kmPerKpc;
    said.push(
      'Black hole ' +
        id +
        ': ' +
        words.format(mass) +
        ' suns. Its horizon, the point of no return, is ' +
        words.format(horizon) +
        ' km across. The shadow around it is ' +
        words.format(shadow) +
        ' km across, ' +
        (shadow < kmPerAu
          ? words.format(shadow / sunWidthKm) + ' times the width of the Sun'
          : words.format(shadow / kmPerAu) + ' times the distance from Earth to the Sun') +
        '.' +
        (eddingtonRatio === undefined
          ? ''
          : ' It shines at ' +
            percent(eddingtonRatio) +
            ' of the Eddington limit, where its own light would push the gas away.') +
        (nuclearMass === undefined
          ? ''
          : nuclearMass
            ? ' Stars bound closely around it, its nucleus, add up to ' + words.format(nuclearMass) + ' suns.'
            : ' No stars are bound closely around it right now, so it has no nucleus of stars.')
    );
  }
  if (blackHoles.length > 4) said.push(blackHoles.length + ' black holes in all.');
  return said;
}

/** The black hole in view, once it is close enough to make out its parts. */
export function closeUp({ camera, blackHoles = [] }: Observation) {
  return blackHoles.find(
    ({ id, gravitationalRadius }) =>
      id === camera?.focusId && camera.spanKpc < 200 * gravitationalRadius
  );
}

/** Describe the picture, since most chats cannot look at it. Colors come from shading.ts. */
export function legend(seen: Observation) {
  const { camera, measurements, blackHoles = [] } = seen;
  if (!camera) return;
  const { highlights = [], diskInclination, tiltDegrees } = camera;
  const close = closeUp(seen);
  if (close)
    return [
      'A close-up of black hole ' +
        close.id +
        ', drawn by tracing light through its gravity. The black circle is its shadow, 2.6 times as wide as the horizon, because gravity bends in light that passes nearby.',
      'The bright swirl is gas in the accretion disk, heated as it spirals in. The near half passes in front of the shadow. The far half is behind the hole, but gravity bends its light into an arch over the top. Light from the underside of the disk makes a fainter arc below.',
      'One side is brighter because its gas is turning toward the viewer. The thin ring at the edge of the shadow is light that circled the hole on its way out.',
      ...(diskInclination == null
        ? []
        : [
            'The disk is seen ' +
              diskInclination +
              ' degrees from face-on. The arch and the brighter side stand out near 90 and fade near 0.',
          ]),
      (close.eddingtonRatio === undefined ? '' : flow(close.eddingtonRatio) + ' ') +
        'The fine streaks are illustrative.',
      ...(highlights.length
        ? [
            'Gold labels, each joined to its part by a thin line: ' +
              highlights.map(({ label, target }) => label ?? target).join(', ') +
              '. The camera follows the disk to keep them in view.',
          ]
        : []),
    ];
  return [
    'The screen shows ' +
      distance(camera.spanKpc) +
      ' across its shorter side' +
      (tiltDegrees === undefined
        ? '.'
        : ', tilted ' + Math.round(tiltDegrees) + ' degrees. 0 looks down on the disk and 90 is edge-on.'),
    measurements?.stellarMass === 0
      ? 'There are no stars to see yet.'
      : 'Points of light are star clusters, blue-white when young, turning yellow and then orange with age.',
    'Clouds are gas in false color by temperature: blue is cooling gas near ten thousand K, muted amber is the hot halo above a million K, and white is gas heated by supernovae or a black hole. Pink is gas lit up by hot young stars. Dark patches are dust.',
    camera.darkMatterVisible
      ? 'The blue haze or dots are dark matter, which would be invisible in reality.'
      : 'Dark matter is hidden.',
    ...(blackHoles.length > 1 ? ['Small white circles with numbers mark the black holes.'] : []),
    ...(highlights.length
      ? [
          'Rings, always drawn as circles whatever the shape inside: ' +
            highlights
              .map(
                ({ label, target }) =>
                  (label ?? target) +
                  (target === 'gas' ? ' (rose)' : target === 'darkMatter' ? ' (blue)' : ' (gold)')
              )
              .join(', ') +
            '.',
        ]
      : []),
  ];
}
