import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlackHole } from '../src/black-holes/traits';
import { Mass, Position, Velocity } from '../src/bodies/traits';
import { cameraActions, spriteActions } from '../src/frontends/webgpu/actions';
import {
  createCamera,
  followTarget,
  observeCamera,
  updateCamera,
} from '../src/frontends/webgpu/camera';
import { formatReadout } from '../src/frontends/webgpu/readout';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { present, snapshot } from '../src/frontends/webgpu/snapshot';
import { OrbitCamera, Playback, WebGPURenderer } from '../src/frontends/webgpu/traits';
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
  view.add(WebGPURenderer(renderer), OrbitCamera(createCamera()), Playback);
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
  world.add(OrbitCamera(createCamera()));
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

await test('the zoom slider covers the camera range and stops a previous zoom', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const controls = cameraActions(world);
  const initial = formatReadout(world, 800).scale;
  controls.zoom(-2);
  updateCamera(camera, 1 / 60, 1);
  assert.ok(formatReadout(world, 800).scale.zoom > initial.zoom);

  for (const [level, distance] of [
    [0, 2000],
    [0.5, Math.sqrt(2000 * 1e-12)],
    [1, 1e-12],
  ]) {
    const before = camera.zoomLevel;
    controls.scrubZoom(level);
    assert.equal(camera.zoomLevel, before);
    updateCamera(camera, 1 / 60, 1);
    assert.ok((camera.zoomLevel - before) * (level - camera.zoomLevel) > 0);
    for (let i = 0; i < 30; i++) updateCamera(camera, 1 / 60, 1);
    assert.equal(camera.zoomTarget, undefined);
    assert.ok(Math.abs(camera.orbit[0] / distance - 1) < 1e-6);
    assert.ok(Math.abs(formatReadout(world, 800).scale.zoom - level) < 1e-6);
  }
  controls.scrubZoom(initial.zoom);
  for (let i = 0; i < 30; i++) updateCamera(camera, 1 / 60, 1);
  assert.equal(formatReadout(world, 800).scale.label, initial.label);
});

await test('the ruler stays fixed while its label follows the center plane through zoom', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.add(OrbitCamera(createCamera()));
  for (const [kpc, unit] of [
    [34, 'kpc'],
    [0.2, 'pc'],
    [1e-6, 'AU'],
    [1e-10, 'km'],
  ] as const) {
    const camera = createCamera(kpc);
    world.set(OrbitCamera, camera);
    updateCamera(camera, 0, 16 / 9);
    const { scale } = formatReadout(world, 1080);
    assert.equal(scale.width, 120);
    assert.ok(scale.label.endsWith(' ' + unit));
    const inKpc =
      parseFloat(scale.label.replaceAll(',', '')) *
      { kpc: 1, pc: 0.001, AU: 1 / 206264806, km: 1 / 3.085677581e16 }[unit];
    const projected = (inKpc * camera.projection[5] * 540) / kpc;
    // Three significant digits round the displayed length by at most 0.5%.
    assert.ok(Math.abs(projected / scale.width - 1) < 0.005);
  }
});

test('physical framing matches the projected short edge at galaxy and close-up scales', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const actions = cameraActions(world);
  for (const aspect of [16 / 9, 390 / 844]) {
    for (const spanKpc of [450, 20, 0.1, 1e-6, 1e-10]) {
      const previous = camera.orbit[0];
      assert.equal(actions.setView({ action: 'setView', spanKpc }, aspect), undefined);
      const goal = observeCamera(camera, aspect, false).zoomTarget!;
      assert.ok(Math.abs(goal.spanKpc / spanKpc - 1) < 1e-10);
      assert.equal(camera.orbit[0], previous);
      updateCamera(camera, 1 / 60, aspect);
      assert.ok((camera.orbit[0] - previous) * (goal.distance - camera.orbit[0]) > 0);
      for (let i = 0; i < 150; i++) updateCamera(camera, 1 / 60, aspect);
      const view = observeCamera(camera, aspect, false);
      assert.equal(view.zoomTarget, null);
      assert.equal(view.distance, goal.distance);
      const projected = (2 * view.distance) / Math.max(camera.projection[0], camera.projection[5]);
      assert.ok(Math.abs(projected / spanKpc - 1) < 1e-6);
    }
  }
});

test('agent zoom damps independently of frame rate and yields to manual zooms', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const actions = cameraActions(world);
  for (const fps of [10, 30, 60, 120]) {
    actions.zoomTo(0);
    updateCamera(camera, 1, 1);
    actions.zoom(-1);
    actions.zoomTo(1);
    for (let i = 0; i < fps / 10; i++) updateCamera(camera, 1 / fps, 1);
    assert.ok(camera.zoomLevel > 0 && camera.zoomLevel < 0.04);
    // Repeated requests for the same destination must not restart the glide.
    actions.zoomTo(1);
    for (let i = 0; i < (4 * fps) / 10; i++) updateCamera(camera, 1 / fps, 1);
    const halfway = camera.zoomLevel;
    assert.ok(Math.abs(halfway - 0.5) < 1e-6);
    actions.zoomTo(0.25);
    assert.equal(camera.zoomLevel, halfway);
    for (let i = 0; i < fps; i++) {
      const before = camera.zoomLevel;
      updateCamera(camera, 1 / fps, 1);
      assert.ok(camera.zoomLevel <= before && camera.zoomLevel >= 0.25 - 1e-7);
    }
    assert.equal(camera.zoomTarget, undefined);
    assert.ok(Math.abs(camera.zoomLevel - 0.25) < 1e-7);
  }
  actions.zoomTo(1);
  actions.zoom(0.1);
  assert.equal(camera.zoomTarget, undefined);
  actions.zoomTo(1);
  actions.setZoomDirection(-1);
  assert.equal(camera.zoomTarget, undefined);
  actions.zoomTo(1);
  actions.scrubZoom(0.4);
  assert.ok(Math.abs(observeCamera(camera, 1, false).zoomTarget!.zoomLevel - 0.4) < 1e-6);
  updateCamera(camera, 0.5, 1);
  assert.equal(camera.zoomTarget, undefined);
});

test('a view command glides focus and zoom together and freezes during placement', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  const renderer = { layers: { darkMatter: { visible: false } } } as Renderer;
  world.add(OrbitCamera(camera), WebGPURenderer(renderer));
  const state = () => observeCamera(camera, 1, false);
  camera.controls.focusId = 2;
  followTarget(camera, [10, 0, 0], 0);
  const start = state().zoomLevel;
  cameraActions(world).setView({ action: 'setView', target: 'galaxy', spanKpc: 0.001 }, 1);
  const goal = state().zoomTarget!;
  assert.equal(state().transitioning, true);
  function frame(seconds: number) {
    followTarget(camera, [0, 0, 0], seconds);
    updateCamera(camera, seconds, 1);
  }
  for (let i = 0; i < 30; i++) {
    frame(1 / 30);
    const pan = 1 - camera.target[0] / 10;
    const zoom = (camera.zoomLevel - start) / (goal.zoomLevel - start);
    assert.ok(Math.abs(pan - zoom) < 1e-6);
    if (i === 14) {
      camera.controls.placing = true;
      const before = camera.orbit[0];
      frame(1);
      assert.equal(camera.orbit[0], before);
      assert.ok(Math.abs(camera.target[0] - 5) < 1e-6);
      camera.controls.placing = false;
    }
  }
  assert.equal(camera.target[0], 0);
  assert.equal(state().distance, goal.distance);
  assert.equal(state().transitioning, false);
  camera.controls.focusId = 2;
  assert.equal(state().transitioning, true);
});

test('view presets use live radii, synchronize visibility and reject unavailable sizes atomically', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  const renderer = { layers: { darkMatter: { visible: false } } } as Renderer;
  world.add(OrbitCamera(camera), WebGPURenderer(renderer));
  const { setView } = cameraActions(world);
  const view = () => observeCamera(camera, 1, formatReadout(world, 800).darkMatterVisible);
  camera.controls.focusId = 2;
  const original = view();
  assert.match(setView({ action: 'setView', target: 'halo' }, 1)!, /No measurable/);
  assert.match(setView({ action: 'setView', spanKpc: 1e9, darkMatterVisible: true }, 1)!, /range/);
  assert.deepEqual(view(), original);
  world.set(Measurements, { gasRadius90: 25, darkMatterRadius90: 160 });
  setView({ action: 'setView', target: 'halo' }, 1);
  assert.equal(camera.focusId, 1);
  assert.equal(view().darkMatterVisible, true);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 400) < 1e-8);
  setView({ action: 'setView', darkMatterVisible: false }, 1);
  setView({ action: 'setView', darkMatterVisible: false }, 1);
  assert.equal(view().darkMatterVisible, false);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 400) < 1e-8);
  setView({ action: 'setView', target: 'galaxy' }, 1);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 62.5) < 1e-8);
  world.set(Measurements, { stellarRadius90: 4 });
  setView({ action: 'setView', target: 'galaxy', darkMatterVisible: true }, 1);
  assert.equal(view().darkMatterVisible, true);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 10) < 1e-8);
});

test('camera inputs cannot cut the rendered orbit, including on the first frame', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const camera = createCamera();
  world.add(OrbitCamera(camera));
  const actions = cameraActions(world);
  const before = [...camera.orbit];
  actions.turn(0.5, 0.3);
  actions.zoomTo(0.077);
  actions.setView({ action: 'setView', spanKpc: 80 }, 1);
  const destination = camera.zoomTarget!.distance;
  assert.deepEqual(camera.orbit, before);
  updateCamera(camera, 0, 1);
  assert.deepEqual(camera.orbit, before);
  updateCamera(camera, 1 / 60, 1);
  const [distance, theta, phi] = camera.orbit;
  assert.ok(distance > before[0] && distance < destination);
  assert.ok(theta > before[1] && theta < before[1] + 0.5);
  assert.ok(phi > before[2] && phi < before[2] + 0.3);
  for (let i = 0; i < 65; i++) updateCamera(camera, 1 / 60, 1);
  assert.equal(camera.orbit[0], destination);
  assert.equal(camera.zoomTarget, undefined);
});

test('Klipp keeps orbit direction and projection finite at horizon scales', () => {
  const camera = createCamera(1e-12, 1.13, 0.82);
  followTarget(camera, [180, 10, -320], 0);
  updateCamera(camera, 0, 0.5);
  const [distance, theta, phi] = camera.orbit;
  assert.equal(distance, 1e-12);
  assert.ok(Math.abs(camera.view[2] - Math.sin(phi) * Math.sin(theta)) < 1e-9);
  assert.ok(Math.abs(camera.view[6] - Math.cos(phi)) < 1e-9);
  assert.ok(Math.abs(camera.view[10] - Math.sin(phi) * Math.cos(theta)) < 1e-9);
  assert.ok(camera.projection.every(Number.isFinite));
});
