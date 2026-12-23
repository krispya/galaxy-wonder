import { createActions, R, type TraitRecord, type World } from 'koota';
import { primaryHole } from '../black-holes/actions';
import { BlackHole } from '../black-holes/traits';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { temperatureOf } from '../cooling/rates';
import { Gas } from '../gas/traits';
import { DarkMatter } from '../halo/traits';
import {
  MEASUREMENT_INTERVAL_MYR,
  observeStellarFeedback,
  sampleStellarFeedback,
} from '../stars/feedback';
import { Star } from '../stars/traits';
import { Time } from '../time/traits';
import { maxMetricSamples } from './metrics';
import { massProfile } from './profile';
import { MeasurementHistory, Measurements } from './traits';

type Vector = TraitRecord<typeof Position>;

const measurementActions = createActions((world) => {
  const clouds = world.query(R(Gas, Mass, Position));
  const halo = world.query(DarkMatter, R(Mass, Position));
  const stars = world.query(R(Star, Mass, Position, Velocity));
  const orbits = world
    .query(Star, Mass, Position, Velocity, Acceleration)
    .select(R(Mass, Position, Velocity, Acceleration));

  const gasProfile = massProfile();
  const haloProfile = massProfile();
  const stellarProfile = massProfile();

  // Sleeping gas often keeps the same thermodynamic state across several readings.
  // Validate both inputs on every hit, even when a different particle occupies the row.
  let temperatures = new Float64Array(0);
  function measureGas(center: Vector) {
    const gasCount = clouds.length;
    if (temperatures.length < 3 * gasCount) {
      temperatures = new Float64Array(3 * Math.ceil(gasCount / 1024) * 1024);
    }
    gasProfile.reset(gasCount);
    let gasMass = 0;
    let gasMetalMass = 0;
    let temperatureByMass = 0;
    let hotGasMass = 0;
    // Height along the axis of the initial disk, against the radius around it.
    let heights = 0;
    let radii = 0;
    for (const [gas, mass, p, { count }, offset] of clouds.tables()) {
      for (let i = 0; i < count; i++) {
        const value = mass.value[i];
        const x = p.x[i] - center.x;
        const y = p.y[i] - center.y;
        const z = p.z[i] - center.z;
        gasProfile.add(offset + i, x, y, z, value);
        heights += value * y * y;
        radii += value * (x * x + z * z);
        gasMass += value;
        gasMetalMass += gas.metals[i] * value;
        const density = gas.density[i];
        const energy = gas.energy[i];
        const slot = 3 * (offset + i);
        let temperature = temperatures[slot + 2];
        if (!temperature || temperatures[slot] !== density || temperatures[slot + 1] !== energy) {
          temperature = temperatureOf(density, energy);
          temperatures[slot] = density;
          temperatures[slot + 1] = energy;
          temperatures[slot + 2] = temperature;
        }
        temperatureByMass += temperature * value;
        if (temperature >= 1e6) hotGasMass += value;
      }
    }
    return {
      gasCount,
      gasMass,
      gasMetalMass,
      meanGasTemperatureK: gasMass ? temperatureByMass / gasMass : 0,
      hotGasMass,
      gasRadius90: gasProfile.radiusAt(0.9 * gasMass),
      gasThickness: radii > 0 ? Math.sqrt(heights / radii) : 0,
    };
  }

  function measureHalo(center: Vector) {
    haloProfile.reset(halo.length);
    let darkMatterMass = 0;
    for (const [mass, p, { count }, offset] of halo.tables()) {
      for (let i = 0; i < count; i++) {
        const value = mass.value[i];
        haloProfile.add(offset + i, p.x[i] - center.x, p.y[i] - center.y, p.z[i] - center.z, value);
        darkMatterMass += value;
      }
    }
    return {
      darkMatterCount: halo.length,
      darkMatterMass,
      darkMatterRadius90: haloProfile.radiusAt(0.9 * darkMatterMass),
    };
  }

  function measureStars(center: Vector, bulk: Vector, elapsed: number) {
    stellarProfile.reset(stars.length);
    let stellarMass = 0;
    let stellarAgeByMass = 0;
    let youngStellarMass = 0;
    let formed = 0;
    // The stars' angular momentum about the center. Its direction is the disk's axis.
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const [star, mass, position, velocity, { count }, offset] of stars.tables()) {
      for (let i = 0; i < count; i++) {
        const value = mass.value[i];
        const x = position.x[i] - center.x;
        const y = position.y[i] - center.y;
        const z = position.z[i] - center.z;
        stellarProfile.add(offset + i, x, y, z, value);
        stellarMass += value;
        stellarAgeByMass += star.age[i] * value;
        const vx = velocity.x[i] - bulk.x;
        const vy = velocity.y[i] - bulk.y;
        const vz = velocity.z[i] - bulk.z;
        sx += value * (y * vz - z * vy);
        sy += value * (z * vx - x * vz);
        sz += value * (x * vy - y * vx);

        // Winds return mass to the gas. Count what formed at birth.
        if (star.age[i] < 10) {
          formed += star.birthMass[i];
          youngStellarMass += value;
        }
      }
    }
    const halfMassRadius = stellarProfile.radiusAt(0.5 * stellarMass);
    const length = Math.hypot(sx, sy, sz) || 1;
    return {
      starCount: stars.length,
      stellarMass,
      youngStellarMass,
      meanStellarAgeMyr: stellarMass ? stellarAgeByMass / stellarMass : 0,
      formationRate: elapsed ? formed / Math.min(10, elapsed) : 0,
      halfMassRadius,
      stellarRadius90: stellarProfile.radiusAt(0.9 * stellarMass),
      ...measureDisk(center, bulk, halfMassRadius, sx / length, sy / length, sz / length),
    };
  }

  // How fast the stars from half to twice the half mass radius go around the axis, against the
  // circular speed there. A circular orbit's speed squared is its radius times the pull toward
  // the axis, and each star still holds the softened pull of every body from its last step.
  // Thickness compares the same stars' typical height above the disk with their radius in it.
  function measureDisk(
    center: Vector,
    bulk: Vector,
    halfMassRadius: number,
    axisX: number,
    axisY: number,
    axisZ: number
  ) {
    let ringMass = 0;
    let around = 0;
    let circular = 0;
    let heights = 0;
    let radii = 0;
    for (const [mass, position, velocity, acceleration, { count }] of orbits.tables()) {
      for (let i = 0; i < count; i++) {
        const x = position.x[i] - center.x;
        const y = position.y[i] - center.y;
        const z = position.z[i] - center.z;
        const height = x * axisX + y * axisY + z * axisZ;
        const radius = Math.sqrt(Math.max(x * x + y * y + z * z - height * height, 0));
        if (!(radius > 0.5 * halfMassRadius && radius < 2 * halfMassRadius)) continue;
        const vx = velocity.x[i] - bulk.x;
        const vy = velocity.y[i] - bulk.y;
        const vz = velocity.z[i] - bulk.z;
        const turning =
          (y * vz - z * vy) * axisX + (z * vx - x * vz) * axisY + (x * vy - y * vx) * axisZ;
        const ax = acceleration.x[i];
        const ay = acceleration.y[i];
        const az = acceleration.z[i];
        const pull = x * ax + y * ay + z * az;
        const lift = height * (ax * axisX + ay * axisY + az * axisZ);
        const value = mass.value[i];
        ringMass += value;
        around += (value * turning) / radius;
        circular += value * (lift - pull);
        heights += value * height * height;
        radii += value * radius * radius;
      }
    }
    return {
      rotation: circular > 0 ? around / Math.sqrt(ringMass * circular) : 0,
      stellarThickness: radii > 0 ? Math.sqrt(heights / radii) : 0,
    };
  }

  return { measureGas, measureHalo, measureStars };
});

/**
 * Measures the galaxy about its black hole, which sinks to the bottom of the potential. The sums
 * walk every body and the galaxy changes slowly, so we space regular readings by at least 0.5 Myr.
 */
export function measureGalaxy(world: World, force = false) {
  const { elapsed } = world.get(Time)!;
  if (!force && elapsed < world.get(Measurements)!.due) return;
  const hole = primaryHole(world);
  const center = hole?.get(Position) ?? { x: 0, y: 0, z: 0 };
  const bulk = hole?.get(Velocity) ?? { x: 0, y: 0, z: 0 };

  const holes = world.query(R(BlackHole));
  let blackHoleMass = 0;
  let blackHoleAccretionRate = 0;
  holes.each((hole) => {
    blackHoleMass += hole.mass;
    blackHoleAccretionRate += hole.accretionRate;
  });
  const { measureGas, measureHalo, measureStars } = measurementActions(world);
  const gas = measureGas(center);
  const metallicity = gas.gasMass > 0 ? gas.gasMetalMass / gas.gasMass : null;
  world.set(Measurements, {
    ...gas,
    ...measureHalo(center),
    ...measureStars(center, bulk, elapsed),
    blackHoleCount: holes.length,
    blackHoleMass,
    blackHoleAccretionRate,
    metallicity: metallicity ?? 0,
    due: elapsed + MEASUREMENT_INTERVAL_MYR,
  });
  sampleStellarFeedback(world, elapsed, metallicity);
  recordSample(world, elapsed, force);
}

/** Give agents a missing mean when there is no mass to average. */
export function readMeasurements(world: World) {
  const { due, ...measurements } = world.get(Measurements)!;
  return {
    ...measurements,
    meanGasTemperatureK: measurements.gasMass ? measurements.meanGasTemperatureK : null,
    meanStellarAgeMyr: measurements.stellarMass ? measurements.meanStellarAgeMyr : null,
    stellarThickness: measurements.stellarMass ? measurements.stellarThickness : null,
    gasThickness: measurements.gasMass ? measurements.gasThickness : null,
  };
}

function recordSample(world: World, elapsed: number, edited: boolean) {
  const history = world.get(MeasurementHistory)!;
  const measurements = readMeasurements(world);
  const { sinceStart, recent } = observeStellarFeedback(world);
  // Edits can produce distinct readings at the same simulated time, including while paused.
  const id = (history.at(-1)?.id ?? 0) + 1;
  history.push({
    id,
    elapsed,
    edited,
    values: {
      ...measurements,
      ...sinceStart,
      metallicity: measurements.gasMass ? measurements.metallicity : null,
      durationMyr: recent?.durationMyr ?? null,
      supernovaePerMyr: recent?.supernovaePerMyr ?? null,
      gasReturnPerMyr: recent?.gasReturnPerMyr ?? null,
      newMetalsPerMyr: recent?.newMetalsPerMyr ?? null,
      metallicityChangePerMyr: recent?.metallicityChangePerMyr ?? null,
    },
  });
  if (history.length > maxMetricSamples) history.shift();
}
