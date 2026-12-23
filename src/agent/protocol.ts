import { z } from 'zod';
import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../halo/config';
import {
  maxMetricFields,
  maxMetricSamples,
  metricUnits,
  type Metric,
} from '../measurements/metrics';
import { viewGuide } from './guide';
import { holeParts, maxHoles, maxTourStops, speeds, tourStops } from './limits';

const coordinate = z.number().min(-2000).max(2000);
const holeId = z.int().positive();

const edit = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('setSpeed'),
    speed: z.literal(speeds).describe('Myr per second. Zero pauses the clock.'),
  }),
  z
    .strictObject({
      action: z.literal('setParticles'),
      gas: z.int().min(0).max(MAX_GAS_COUNT).optional(),
      darkMatter: z.int().min(0).max(MAX_DARK_MATTER_COUNT).optional(),
    })
    .refine(({ gas, darkMatter }) => gas !== undefined || darkMatter !== undefined, {
      message: 'Specify gas or darkMatter.',
    }),
  z.strictObject({
    action: z.literal('spawnBlackHole'),
    mass: z.number().min(1e5).max(1e9).describe('Solar masses'),
    offset: z
      .tuple([coordinate, coordinate, coordinate])
      .refine(([x, y, z]) => Math.hypot(x, y, z) > 0, 'Offset must be nonzero.')
      .describe('Relative x, y, z in kpc. The initial disk lies in the x-z plane.'),
    around: holeId.optional().describe('Black hole ID. Defaults to the primary, 1.'),
    infall: z
      .boolean()
      .optional()
      .describe('True starts at rest relative to the host. Defaults to orbit.'),
  }),
]);

const setView = z
  .strictObject({
    action: z.literal('setView'),
    target: z
      .enum(['halo', 'galaxy', 'gas'])
      .optional()
      .describe(
        'Center on the primary and frame 90% of the mass with a margin. Halo shows dark matter. Galaxy frames stars, falling back to gas. Galaxy and gas hide dark matter.'
      ),
    spanKpc: z
      .number()
      .positive()
      .optional()
      .describe(
        'Ease to this many kpc across the shorter screen dimension at the focus. Overrides automatic framing.'
      ),
    darkMatterVisible: z
      .boolean()
      .optional()
      .describe(
        'Show or hide dark matter without changing particles. Overrides the target default.'
      ),
    tiltDegrees: z
      .number()
      .min(0)
      .max(90)
      .optional()
      .describe('Turn to view the initial disk face-on (0) through edge-on (90).'),
    highlight: z
      .literal(true)
      .optional()
      .describe('Ring what the target frames, in place of any earlier rings and labels.'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe('Words to show on that ring instead of its name.'),
    caption: z
      .string()
      .trim()
      .min(1)
      .max(280)
      .optional()
      .describe('A sentence or two of your own to show on a card over the view.'),
  })
  .refine(
    ({ target, spanKpc, darkMatterVisible, tiltDegrees }) =>
      [target, spanKpc, darkMatterVisible, tiltDegrees].some((value) => value !== undefined),
    { message: 'Specify target, spanKpc, darkMatterVisible or tiltDegrees.' }
  )
  .refine(({ target, highlight }) => target || !highlight, {
    message: 'Name a target to highlight.',
  })
  .refine(({ highlight, label }) => highlight || label === undefined, {
    message: 'A label needs highlight=true.',
  });

const highlight = z
  .strictObject({
    action: z.literal('highlight'),
    target: z
      .enum(['stars', 'gas', 'darkMatter', 'blackHole', 'anatomy', ...holeParts, 'none'])
      .describe(
        'Label something on the user’s screen. Stars, gas and dark matter are ringed at the radius holding 90% of their mass. Anatomy labels every part of a black hole and zooms in on it. The names after it label one part. After anatomy, naming one part leaves only that label. None removes all rings and labels.'
      ),
    id: holeId.optional().describe('Black hole ID. Defaults to the primary, 1.'),
    radiusKpc: z
      .number()
      .positive()
      .max(1000)
      .optional()
      .describe('Ring this radius instead.'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe('Words to show there instead of its name.'),
    caption: z
      .string()
      .trim()
      .min(1)
      .max(280)
      .optional()
      .describe('A sentence or two of your own to show on a card over the view.'),
  })
  .refine(
    ({ target, id }) =>
      id === undefined || !['stars', 'gas', 'darkMatter', 'none'].includes(target),
    { message: 'Only a black hole has an ID.' }
  )
  .refine(
    ({ target, radiusKpc }) =>
      radiusKpc === undefined || ['stars', 'gas', 'darkMatter', 'blackHole'].includes(target),
    { message: 'Only a ring has a radius.' }
  )
  .refine(({ target, label }) => label === undefined || !['anatomy', 'none'].includes(target), {
    message: 'Label one part at a time.',
  });

/** What moves the camera or draws on the screen. The galaxy itself stays as it is. */
export const show = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('focus'), id: holeId }),
  z.strictObject({
    action: z.literal('zoomTo'),
    level: z
      .number()
      .min(0)
      .max(1)
      .describe('Ease to a logarithmic zoom from 0 (wide) to 1 (close).'),
  }),
  setView,
  highlight,
  z.strictObject({
    action: z.literal('startTour'),
    stops: z
      .array(
        z
          .strictObject({
            title: z.string().trim().min(1).max(60).describe('Heads the card at this stop.'),
            view: z
              .discriminatedUnion('action', [setView, highlight])
              .describe('What to show there, with your words for the card as its caption.'),
          })
          .refine(({ view }) => view.caption, { message: 'Every stop needs a caption.' })
          .refine(({ view }) => view.target !== 'none', { message: 'Every stop shows something.' })
      )
      .min(1)
      .max(maxTourStops)
      .optional()
      .describe(
        'Build these from the conversation: where the user wants to go, in an order that tells a story, in words that suit them. Three to six is plenty. Omit them for the standard tour, which has six stops and captions with live numbers.'
      ),
  }),
  z
    .strictObject({
      action: z.literal('tour'),
      stop: z
        .union([z.int().min(1), z.enum(['next', 'back', 'end', ...tourStops])], {
          error: 'Use next, back, end, a number or one of ' + tourStops.join(', ') + '.',
        })
        .describe(
          'A name leads a tour one ready-made stop at a time, in whatever order you choose. A number, next, back or end moves the tour in progress. The user can also move it with buttons on screen.'
        ),
      caption: z
        .string()
        .trim()
        .min(1)
        .max(280)
        .optional()
        .describe('Your own words for this stop instead of its usual caption.'),
      after: z
        .int()
        .min(1)
        .optional()
        .describe(
          'With next, the number of the stop the user last heard about. If they have gone further with the buttons on screen, next follows them.'
        ),
    })
    .refine(({ stop, after }) => stop === 'next' || after === undefined, {
      message: 'Use after with next.',
    })
    .refine(({ stop, caption }) => stop !== 'end' || caption === undefined, {
      message: 'The end has no caption.',
    }),
]);

export const action = z.discriminatedUnion('action', [...edit.options, ...show.options]);

export const query = z.enum(['state', 'black-holes', 'camera']);
const metric = z.enum(Object.keys(metricUnits) as Metric[]);
export const metrics = z.strictObject({
  query: z.literal('metrics'),
  fields: z
    .array(metric)
    .min(1)
    .max(maxMetricFields)
    .refine((fields) => new Set(fields).size === fields.length, 'Choose distinct fields.'),
  after: z
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Omit for the latest sample. Use 0 for retained history or the previous cursor for new samples.'
    ),
});
export const command = z.union([query, metrics, action]);
export type MetricsQuery = z.infer<typeof metrics>;
export type Command = z.infer<typeof command>;
export type Result = { data: object } | { error: string };

export const capabilities = {
  version: 1,
  queries: [...query.options, 'metrics'],
  metrics: {
    fields: metricUnits,
    maxFields: maxMetricFields,
    maxSamples: maxMetricSamples,
    request:
      'GET session.metrics?fields=formationRate,supernovaePerMyr,metallicity or use poll_galaxy with a fields array.',
    browser:
      'await window.galaxy.query("metrics", {fields: ["formationRate", "supernovaePerMyr"], after: 0})',
    polling:
      'Omit after for the latest sample. Use after=0 for retained history, then pass cursor as after. Empty samples mean no new measurements. A true truncated flag indicates a gap before the first returned sample.',
    samples:
      'Each sample has an id and elapsed time in Myr. The edited flag marks readings triggered by population edits. Null means unavailable. Use durationMyr for the actual window of stellar feedback rates.',
  },
  actions: z.toJSONSchema(action, { target: 'draft-2020-12' }),
  viewGuide,
  limits: {
    setParticles:
      'Specify gas or darkMatter or both. Stars and gas share the gas budget. The response includes actual counts.',
    spawnBlackHole:
      'Use a nonzero offset. At most ' + maxHoles + ' simultaneous holes via the API.',
    zoomTo:
      'Logarithmic distance from 0 (wide) to 1 (close). camera.zoomLevel updates immediately. camera.rendered.zoomLevel follows during motion.',
    setView:
      'Supply target, spanKpc, darkMatterVisible or tiltDegrees, or combine them. Add highlight to ring the target in the same move. A span alone keeps the current focus. See camera.minSpanKpc and camera.maxSpanKpc for the current screen.',
    highlight:
      'Zooms out if a ring would not fit, zooms in for the parts of a black hole, and shows dark matter when ringing it. camera.highlights lists what is labelled. Tabs without camera.highlights cannot draw them.',
    startTour:
      'Build stops from what the user wants to see, or omit them for the standard tour. It starts at stop 1. Each stop clears the last one, so give each its whole view. Captions stay as written while the galaxy changes, so leave exact numbers to your own messages.',
    tour: 'Take one stop per message and wait for the user, since each stop changes the screen at once. camera.tour gives the place. Any other view pauses the tour.',
  },
  measurements: {
    cursor: 'Use this sample ID as after to poll for measurements since this state.',
    sampledAtMyr: 'Simulated time of the most recent galaxy measurement.',
    gasMetalMass: 'Total mass of metals currently in the gas, in solar masses.',
    meanGasTemperatureK: 'Gas temperature from the cooling model, weighted by gas mass.',
    hotGasMass: 'Gas mass at or above one million K, in solar masses.',
    meanStellarAgeMyr: 'Age of stellar populations weighted by their current mass.',
    youngStellarMass: 'Current mass in stellar populations younger than 10 Myr, in solar masses.',
    blackHoleMass: 'Sum of all black hole masses, in solar masses.',
    blackHoleAccretionRate: 'Combined accretion rate across all black holes, in solar masses/Myr.',
    halfMassRadius: 'Stellar half-mass radius.',
    stellarThickness:
      'Typical height of the stars above the disk divided by their radius in it. About 0.1 is a thin disk and 0.71 is a perfect ball. Null without stars, and noisy with fewer than a few hundred star particles.',
    gasThickness:
      'The same comparison for all the gas, along the axis of the initial disk. A round halo of gas reads about 0.7, even when cold gas inside it has settled into a disk. Null without gas.',
    stellarRadius90: 'Radius enclosing 90% of stellar mass.',
    gasRadius90: 'Radius enclosing 90% of gas mass.',
    darkMatterRadius90: 'Radius enclosing 90% of dark matter mass, even when hidden.',
    initialVirialRadius: 'Fixed initial halo radius at 200 times the critical density.',
    radii:
      'Three-dimensional kpc about the primary. Live radii step by about 1%, so two that match may still differ slightly and a slow change can look like none. Zero means empty or unresolved.',
  },
  stellarFeedback: {
    sinceStart: 'Cumulative counts and deposited masses through the latest physics step.',
    recent:
      'Counts, deposited masses and rates over about 10 simulated Myr. Use fromMyr, toMyr and durationMyr for the actual sample interval. Null until two times have been measured.',
    coreCollapseBursts: 'Number of stellar populations that reached their core-collapse burst.',
    coreCollapseSupernovae:
      'Estimated individual explosions from the birth mass of those populations.',
    typeIaSupernovae:
      'Expected Type Ia explosions from the continuous delay model. Can be fractional.',
    gasReturned: 'Total stellar ejecta deposited in gas, including Type Ia ejecta.',
    metalsReturned: 'Total metals deposited in gas, including recycled and newly made metals.',
    newMetalsReturned: 'Newly made metals deposited in gas, including Type Ia ejecta.',
    typeIaEjecta: 'Deposited Type Ia ejecta. In this model it is entirely newly made metals.',
    metallicityChangePerMyr:
      'Net change in the galaxy-wide gas metal mass fraction per Myr. Includes enrichment and changes to the gas inventory. Null when either sample has no gas.',
  },
  camera: {
    diskInclination:
      'Degrees between the view and the axis of the focused black hole’s accretion disk. At 0 it is face-on. Toward 90 the far side arches over the shadow and one side is much brighter.',
    flashes:
      'Counts active core-collapse bursts and black hole outbursts whose centers project inside the camera frame before lensing and obscuration. Null when the tab is hidden.',
  },
  units: {
    elapsed: 'Myr',
    speed: 'Myr/s',
    rate: 'Myr/s',
    mass: 'solar masses',
    distance: 'kpc',
    radii: 'kpc',
    spanKpc: 'kpc across the shorter screen dimension at the focus',
    formationRate: metricUnits.formationRate,
    meanGasTemperatureK: metricUnits.meanGasTemperatureK,
    meanStellarAgeMyr: metricUnits.meanStellarAgeMyr,
    blackHoleAccretionRate: metricUnits.blackHoleAccretionRate,
    supernovaePerMyr: metricUnits.supernovaePerMyr,
    gasReturnPerMyr: metricUnits.gasReturnPerMyr,
    newMetalsPerMyr: metricUnits.newMetalsPerMyr,
    metallicityChangePerMyr: metricUnits.metallicityChangePerMyr,
    accretionRate: 'solar masses/Myr',
    inflowRate: 'solar masses/Myr',
    gasDensity: 'solar masses/kpc³',
    luminosity: 'W',
    metallicity: metricUnits.metallicity,
    rotation: metricUnits.rotation,
    angles: 'radians',
  },
};
