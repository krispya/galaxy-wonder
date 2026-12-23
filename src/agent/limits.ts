export const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25] as const;
export const maxHoles = 32;
export const maxTourStops = 12;
/** Ready-made stops that an agent can lead a tour through in any order. See tour.ts. */
export const tourStops = [
  'halo',
  'gas',
  'fallingGas',
  'stars',
  'newStars',
  'above',
  'side',
  'blackHole',
  'disk',
  'innerEdge',
  'shadow',
  'photonRing',
  'brightSide',
  'arch',
] as const;
/** What the close-up of a black hole shows. See src/frontends/webgpu/anatomy.ts. */
export const holeParts = [
  'shadow',
  'photonRing',
  'innerEdge',
  'disk',
  'farSide',
  'brightSide',
] as const;

/** How much sky shows both the cool gas in the middle and the hot halo around it. */
export const gasSpanKpc = 25;
