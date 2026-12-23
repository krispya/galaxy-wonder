// Keep the largest history reply within the relay's 128 KiB message limit.
export const maxMetricFields = 8;
export const maxMetricSamples = 128;

export const metricUnits = {
  gasMass: 'solar masses',
  gasMetalMass: 'solar masses',
  metallicity: 'gas metal mass fraction',
  meanGasTemperatureK: 'K',
  hotGasMass: 'solar masses',
  stellarMass: 'solar masses',
  youngStellarMass: 'solar masses',
  meanStellarAgeMyr: 'Myr',
  formationRate: 'solar masses/Myr',
  darkMatterMass: 'solar masses',
  gasCount: 'particles',
  starCount: 'stellar populations',
  darkMatterCount: 'particles',
  halfMassRadius: 'kpc',
  gasRadius90: 'kpc',
  stellarRadius90: 'kpc',
  darkMatterRadius90: 'kpc',
  rotation: 'fraction of circular speed',
  stellarThickness: 'height ÷ radius',
  gasThickness: 'height ÷ radius',
  blackHoleCount: 'black holes',
  blackHoleMass: 'solar masses',
  blackHoleAccretionRate: 'solar masses/Myr',
  coreCollapseBursts: 'bursts since start',
  coreCollapseSupernovae: 'estimated explosions since start',
  typeIaSupernovae: 'expected explosions since start',
  gasReturned: 'solar masses since start',
  metalsReturned: 'solar masses since start',
  newMetalsReturned: 'solar masses since start',
  typeIaEjecta: 'solar masses since start',
  supernovaePerMyr: 'estimated explosions/Myr',
  gasReturnPerMyr: 'solar masses/Myr',
  newMetalsPerMyr: 'solar masses/Myr',
  metallicityChangePerMyr: 'gas metal mass fraction/Myr',
  durationMyr: 'Myr',
};

export type Metric = keyof typeof metricUnits;
export type MetricSample = {
  id: number;
  elapsed: number;
  edited: boolean;
  values: Record<Metric, number | null>;
};
