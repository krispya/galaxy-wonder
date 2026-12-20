import { z } from 'zod';
import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../halo/config';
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
  z.strictObject({ action: z.literal('zoomTo'), level: z.number().min(0).max(1) }),
]);

export const query = z.enum(['state', 'black-holes', 'camera']);
export const command = z.union([query, action]);
export type Command = z.infer<typeof command>;
export type Result = { data: object } | { error: string };

export const capabilities = {
  version: 1,
  queries: query.options,
  actions: z.toJSONSchema(action, { target: 'draft-2020-12' }),
  limits: {
    setParticles:
      'Specify gas or darkMatter or both. Stars and gas share the gas budget. The response includes actual counts.',
    spawnBlackHole:
      'Use a nonzero offset. At most ' + maxHoles + ' simultaneous holes via the API.',
    zoomTo: 'Logarithmic distance from 0 (wide) to 1 (close).',
  },
  units: {
    elapsed: 'Myr',
    speed: 'Myr/s',
    rate: 'Myr/s',
    mass: 'solar masses',
    distance: 'kpc',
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
