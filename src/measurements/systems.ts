import { R, type World } from 'koota';
import { primaryHole } from '../black-holes/actions';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { DarkMatter } from '../halo/traits';
import { Star } from '../stars/traits';
import { Time } from '../time/traits';
import { Measurements } from './traits';

/**
 * Measures the galaxy about its black hole, which sinks to the bottom of the potential. The sums
 * walk every body and the galaxy changes slowly, so they are taken twice per megayear.
 */
export function measureGalaxy(world: World, force = false) {
  const { elapsed } = world.get(Time)!;
  if (!force && elapsed < world.get(Measurements)!.due) return;
  const hole = primaryHole(world);
  const center = hole?.get(Position) ?? { x: 0, y: 0, z: 0 };
  const bulk = hole?.get(Velocity) ?? { x: 0, y: 0, z: 0 };

  // Reuse logarithmic shells for each component. They resolve about 10 pc at the
  // nucleus and 1% in the outskirts, without sorting particles on every sample.
  const shells = new Float64Array(1024);
  function addMass(x: number, y: number, z: number, mass: number) {
    const shell = Math.round(100 * Math.log1p(Math.sqrt(x * x + y * y + z * z)));
    shells[Math.min(shell, shells.length - 1)] += mass;
  }
  function radiusAt(mass: number) {
    let shell = 0;
    let enclosed = shells[0];
    while (enclosed < mass && shell < shells.length - 1) enclosed += shells[++shell];
    return Math.expm1(shell / 100);
  }

  const totals = { gasMass: 0, metals: 0, darkMatterMass: 0, stellarMass: 0, formed: 0 };
  const clouds = world.query(R(Gas, Mass, Position));
  clouds.each((gas, { value }, p) => {
    addMass(p.x - center.x, p.y - center.y, p.z - center.z, value);
    totals.gasMass += value;
    totals.metals += gas.metals * value;
  });
  const gasRadius90 = radiusAt(0.9 * totals.gasMass);

  shells.fill(0);
  const halo = world.query(DarkMatter, R(Mass, Position));
  halo.each(({ value }, p) => {
    addMass(p.x - center.x, p.y - center.y, p.z - center.z, value);
    totals.darkMatterMass += value;
  });
  const darkMatterRadius90 = radiusAt(0.9 * totals.darkMatterMass);

  shells.fill(0);
  // The stars' angular momentum about the center. Its direction is the disk's axis
  const spin = { x: 0, y: 0, z: 0 };
  const stars = world.query(R(Star, Mass, Position, Velocity));
  stars.each((star, { value }, position, velocity) => {
    const x = position.x - center.x;
    const y = position.y - center.y;
    const z = position.z - center.z;
    addMass(x, y, z, value);
    totals.stellarMass += value;
    const vx = velocity.x - bulk.x;
    const vy = velocity.y - bulk.y;
    const vz = velocity.z - bulk.z;
    spin.x += value * (y * vz - z * vy);
    spin.y += value * (z * vx - x * vz);
    spin.z += value * (x * vy - y * vx);

    // Winds return mass to the gas. Count what formed at birth.
    if (star.age < 10) totals.formed += star.birthMass;
  });

  const halfMassRadius = radiusAt(0.5 * totals.stellarMass);
  const stellarRadius90 = radiusAt(0.9 * totals.stellarMass);

  // How fast the stars from half to twice the half mass radius go around the axis, against the
  // circular speed there. A circular orbit's speed squared is its radius times the pull toward
  // the axis, and each star still holds the softened pull of every body from its last step
  const length = Math.hypot(spin.x, spin.y, spin.z) || 1;
  const axisX = spin.x / length;
  const axisY = spin.y / length;
  const axisZ = spin.z / length;
  const ring = { mass: 0, around: 0, circular: 0 };
  world
    .query(Star, Mass, Position, Velocity, Acceleration)
    .select(R(Mass, Position, Velocity, Acceleration))
    .each(({ value }, position, velocity, acceleration) => {
      const x = position.x - center.x;
      const y = position.y - center.y;
      const z = position.z - center.z;
      const height = x * axisX + y * axisY + z * axisZ;
      const radius = Math.sqrt(Math.max(x * x + y * y + z * z - height * height, 0));
      if (!(radius > 0.5 * halfMassRadius && radius < 2 * halfMassRadius)) return;
      const vx = velocity.x - bulk.x;
      const vy = velocity.y - bulk.y;
      const vz = velocity.z - bulk.z;
      const turning =
        (y * vz - z * vy) * axisX + (z * vx - x * vz) * axisY + (x * vy - y * vx) * axisZ;
      const pull = x * acceleration.x + y * acceleration.y + z * acceleration.z;
      const lift =
        height * (acceleration.x * axisX + acceleration.y * axisY + acceleration.z * axisZ);
      ring.mass += value;
      ring.around += (value * turning) / radius;
      ring.circular += value * (lift - pull);
    });

  world.set(Measurements, {
    gasMass: totals.gasMass,
    darkMatterMass: totals.darkMatterMass,
    stellarMass: totals.stellarMass,
    gasCount: clouds.length,
    darkMatterCount: halo.length,
    starCount: stars.length,
    halfMassRadius,
    stellarRadius90,
    gasRadius90,
    darkMatterRadius90,
    rotation: ring.circular > 0 ? ring.around / Math.sqrt(ring.mass * ring.circular) : 0,
    metallicity: totals.gasMass ? totals.metals / totals.gasMass : 0,
    formationRate: elapsed ? totals.formed / Math.min(10, elapsed) : 0,
    due: elapsed + 0.5,
  });
}
