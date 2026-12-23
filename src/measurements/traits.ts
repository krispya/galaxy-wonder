import { trait } from 'koota';
import type { MetricSample } from './metrics';

// The galaxy as a whole, as it was last measured. Masses are in solar masses, the radius holding
// half the stars' mass in kpc and the star formation rate in solar masses per Myr. Counts are
// simulation particles of each kind and metallicity is the share of the gas mass in metals.
// Rotation is the stars' mean orbital speed as a share of the circular speed, 1 for a cold disk
// and near 0 for a ball of random orbits. Thickness is the typical height over the radius. Due is
// the simulation time of the next measurement, in Myr
export const Measurements = trait({
  stellarMass: 0,
  gasMass: 0,
  gasMetalMass: 0,
  meanGasTemperatureK: 0,
  hotGasMass: 0,
  youngStellarMass: 0,
  meanStellarAgeMyr: 0,
  blackHoleCount: 0,
  blackHoleMass: 0,
  blackHoleAccretionRate: 0,
  darkMatterMass: 0,
  starCount: 0,
  gasCount: 0,
  darkMatterCount: 0,
  metallicity: 0,
  halfMassRadius: 0,
  // Approximate three-dimensional radii enclosing 90% of each component's mass, in kpc.
  stellarRadius90: 0,
  gasRadius90: 0,
  darkMatterRadius90: 0,
  rotation: 0,
  stellarThickness: 0,
  gasThickness: 0,
  formationRate: 0,
  due: 0,
});

// History stays in the simulation world. Only the current measurements travel with each frame.
export const MeasurementHistory = trait(() => [] as MetricSample[]);
