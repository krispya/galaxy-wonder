import { z } from 'zod';
import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../halo/config';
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
export const command = z.union([query, action]);
export type Command = z.infer<typeof command>;
export type Result = { data: object } | { error: string };

export const capabilities = {
  version: 1,
  queries: query.options,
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
    halfMassRadius: 'Stellar half-mass radius.',
    stellarRadius90: 'Radius enclosing 90% of stellar mass.',
    gasRadius90: 'Radius enclosing 90% of gas mass.',
    darkMatterRadius90: 'Radius enclosing 90% of dark matter mass, even when hidden.',
    initialVirialRadius: 'Fixed initial halo radius at 200 times the critical density.',
    radii:
      'Three-dimensional kpc about the primary. Live radii use logarithmic shells. Zero means empty or unresolved.',
  },
  units: {
    elapsed: 'Myr',
    speed: 'Myr/s',
    rate: 'Myr/s',
    mass: 'solar masses',
    distance: 'kpc',
    radii: 'kpc',
    spanKpc: 'kpc across the shorter screen dimension at the focus',
    formationRate: 'solar masses/Myr',
    accretionRate: 'solar masses/Myr',
    inflowRate: 'solar masses/Myr',
    gasDensity: 'solar masses/kpc³',
    luminosity: 'W',
    metallicity: 'gas metal mass fraction',
    rotation: 'fraction of circular speed',
    angles: 'radians',
  },
};
