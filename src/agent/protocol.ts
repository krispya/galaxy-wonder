import { z } from 'zod';
import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../halo/config';
import {
  maxMetricFields,
  maxMetricSamples,
  metricUnits,
  type Metric,
} from '../measurements/metrics';
import { viewGuide } from './guide';
import { maxHoles, speeds } from './limits';

const coordinate = z.number().min(-2000).max(2000);
const holeId = z.int().positive();

export const action = z.discriminatedUnion('action', [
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
  z.strictObject({ action: z.literal('focus'), id: holeId }),
  z.strictObject({
    action: z.literal('zoomTo'),
    level: z
      .number()
      .min(0)
      .max(1)
      .describe('Ease to a logarithmic zoom from 0 (wide) to 1 (close).'),
  }),
  z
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
    })
    .refine(
      ({ target, spanKpc, darkMatterVisible }) =>
        target !== undefined || spanKpc !== undefined || darkMatterVisible !== undefined,
      { message: 'Specify target, spanKpc or darkMatterVisible.' }
    ),
]);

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
      'Supply target, spanKpc or darkMatterVisible, or combine them. A span alone keeps the current focus. See camera.minSpanKpc and camera.maxSpanKpc for the current screen.',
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
    stellarRadius90: 'Radius enclosing 90% of stellar mass.',
    gasRadius90: 'Radius enclosing 90% of gas mass.',
    darkMatterRadius90: 'Radius enclosing 90% of dark matter mass, even when hidden.',
    initialVirialRadius: 'Fixed initial halo radius at 200 times the critical density.',
    radii:
      'Three-dimensional kpc about the primary. Live radii use logarithmic shells. Zero means empty or unresolved.',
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
