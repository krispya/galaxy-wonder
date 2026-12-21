import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlackHole } from '../src/black-holes/traits';
import { Mass, Position, Velocity } from '../src/bodies/traits';
import { spriteActions } from '../src/frontends/webgpu/actions';
import { CameraControls, OrbitCamera } from '../src/frontends/webgpu/camera/traits';
import { formatReadout } from '../src/frontends/webgpu/readout';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { snapshot } from '../src/frontends/webgpu/snapshot';
import { present } from '../src/frontends/webgpu/systems';
import { Playback, WebGPURenderer } from '../src/frontends/webgpu/traits';
import { Gas } from '../src/gas/traits';
import { DarkMatter } from '../src/halo/traits';
import { measureGalaxy } from '../src/measurements/systems';
import { Measurements } from '../src/measurements/traits';
import { Star } from '../src/stars/traits';
import { Time } from '../src/time/traits';
import { energyOf, NEUTRAL_WEIGHT, SOLAR_METALLICITY } from '../src/units';
import { createWorld } from '../src/world';

await test('the HUD measures the whole galaxy even when dark matter is hidden', (t) => {
  const simulation = createWorld();
  const view = createWorld();
  t.after(() => {
    simulation.destroy();
    view.destroy();
  });
  const gas = { density: 1e8, smoothing: 0.5, energy: energyOf(8000, NEUTRAL_WEIGHT) };
  simulation.spawn(Gas(gas), Mass({ value: 3e6 }), Position, Velocity);
  simulation.spawn(
    Gas({ ...gas, metals: SOLAR_METALLICITY }),
    Mass({ value: 1e6 }),
    Position,
    Velocity
  );
  simulation.spawn(DarkMatter, Mass({ value: 8e7 }), Position);
  simulation.spawn(
    Star({ age: 4, birthMass: 2e6 }),
    Mass({ value: 1e6 }),
    Position({ x: 2 }),
    Velocity
  );
  simulation.spawn(
    Star({ age: 11, birthMass: 8e6 }),
    Mass({ value: 3e6 }),
    Position({ x: 1 }),
    Velocity
  );
  simulation.spawn(BlackHole({ mass: 1e5, accretionRate: 2500, inflowRate: 1e6 }), Position);
  spriteActions(simulation).attach();
  simulation.set(Time, { elapsed: 12 });
  measureGalaxy(simulation);
  const frame = snapshot(simulation, false, new Float32Array(64));
  assert.equal(frame.darkMatter, 0);
  assert.equal(frame.measurements.darkMatterMass, 8e7);
  assert.ok(Math.abs(frame.measurements.halfMassRadius - 1) < 0.01);

  const renderer = {
    layers: { gas: {}, stars: { columns: { state: {} } }, nebulae: {}, darkMatter: {} },
    device: { queue: { writeBuffer() {} } },
  } as unknown as Renderer;
  view.add(WebGPURenderer(renderer), CameraControls, OrbitCamera, Playback);
  present(view, structuredClone(frame));
  const { text } = formatReadout(view, 1080);
  assert.match(text, /^gas +4\.00×10⁶ M☉ \(50\.0%\)$/m);
  assert.match(text, /metallicity +0\.25 Z☉/);
  assert.match(text, /forming stars +0\.2 M☉\/yr/);
  assert.match(text, /dark matter +8\.00×10⁷ M☉/);
  assert.match(text, /PARTICLES\ndark matter +1\ngas +2\nstars +2$/m);
  assert.match(text, /inflow +1\.00 M☉\/yr/);
  assert.match(text, /accretion +0\.0025 M☉\/yr/);
});

await test('inflow and percentages keep their units aligned as values change', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.add(CameraControls, OrbitCamera);
  const hole = world.spawn(BlackHole);
  for (const [value, expected] of [
    [0, '0.00'],
    [0.25, '0.25'],
    [9.7, '9.70'],
    [10, '10.0'],
    [100, ' 100'],
  ] as const) {
    hole.set(BlackHole, { inflowRate: value * 1e6, eddingtonRatio: value / 100 });
    const { text } = formatReadout(world, 1080);
    assert.ok(text.includes(`inflow          ${expected} M☉/yr`));
    assert.ok(text.includes(`feeding at      ${expected}% of Eddington`));
  }
});
