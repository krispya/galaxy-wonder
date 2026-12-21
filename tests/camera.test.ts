import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { vec4 } from 'math';
import { BlackHole, Outbursts } from '../src/black-holes/traits';
import { cameraActions } from '../src/frontends/webgpu/camera/actions';
import { createCamera } from '../src/frontends/webgpu/camera/rig';
import { moveCamera } from '../src/frontends/webgpu/camera/systems';
import { CameraControls, OrbitCamera } from '../src/frontends/webgpu/camera/traits';
import { observeCamera } from '../src/frontends/webgpu/camera/viewport';
import { startFlashes } from '../src/frontends/webgpu/flashes';
import { formatReadout } from '../src/frontends/webgpu/readout';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { Marker, WebGPURenderer } from '../src/frontends/webgpu/traits';
import { Measurements } from '../src/measurements/traits';
import { Supernovae } from '../src/stars/traits';
import { Pace } from '../src/time/traits';
import { createWorld } from '../src/world';

function setup(t: TestContext, initial?: ReturnType<typeof createCamera>) {
  const world = createWorld();
  t.after(() => world.destroy());
  const canvas = { width: 1, height: 1 };
  const renderer = {
    canvas,
    origin: [0, 0, 0],
    layers: { darkMatter: { visible: false } },
  } as Renderer;
  world.add(CameraControls, initial ? OrbitCamera(initial) : OrbitCamera, WebGPURenderer(renderer));
  function frame(seconds: number) {
    world.set(Pace, { seconds });
    moveCamera(world);
  }
  return {
    world,
    canvas,
    camera: world.get(OrbitCamera)!,
    frame,
    actions: cameraActions(world),
    state: () => observeCamera(world),
  };
}

test('camera observations distinguish active flash sources in the frame', (t) => {
  const { world, frame, state } = setup(t, createCamera(2, 0, Math.PI / 2));
  frame(0);
  world.get(Supernovae)!.push(
    { x: 0, y: 0, z: 0, mass: 1000 },
    { x: 2, y: 0, z: 0, mass: 1000 },
    { x: 0, y: 0, z: 4, mass: 1000 }
  );
  world.get(Outbursts)!.push({ x: 0, y: 0, z: 0 });
  startFlashes(world);

  assert.deepEqual(state().flashes, { supernovaBursts: 1, blackHoleOutbursts: 1 });
  assert.equal(observeCamera(world, true).flashes, null);
});

test('each rendering world owns its camera inputs and Klipp motion', (t) => {
  const a = setup(t);
  const b = setup(t);
  const initial = b.state();
  a.actions.turn(0.5, 0.2);
  a.actions.zoomTo(0.5);
  assert.equal(a.state().zoomLevel, 0.5);
  assert.equal(a.state().rendered.distance, initial.distance);
  assert.ok(a.state().transitioning);
  assert.deepEqual(b.state(), initial);
  a.frame(0.5);
  assert.ok(a.state().rendered.distance < initial.distance);
  assert.ok(a.state().rendered.distance > a.state().distance);
  assert.notEqual(a.state().theta, initial.theta);
  assert.deepEqual(b.state(), initial);
});

test('the approach passes nearby stars and keeps magnifying the distant field', (t) => {
  const { world, frame } = setup(t);
  function project(distance: number, x: number, z: number) {
    const camera = createCamera(distance, 0, Math.PI / 2);
    world.set(OrbitCamera, camera);
    frame(0);
    const point = vec4.create();
    vec4.transformMat4(point, [x, 0, z, 1], camera.view);
    return vec4.transformMat4(point, point, camera.projection);
  }

  // A star one parsec ahead is still visible until the camera passes it.
  const nearby = project(0.2, 0.0001, 0.199);
  assert.ok(nearby[2] > 0 && nearby[2] < nearby[3]);
  assert.ok(project(0.198, 0.0001, 0.199)[3] < 0);

  // A distant star moves outward even when the remaining travel is tiny.
  const far = project(0.001, 0.1, -1);
  const close = project(1e-6, 0.1, -1);
  assert.ok(close[0] / close[3] > 1.2 * (far[0] / far[3]));
  assert.equal(project(1e-6, 0, 0)[0], 0);
});

test('the zoom slider covers the camera range and stops a previous zoom', (t) => {
  const { world, camera, actions, frame, state } = setup(t);
  const initial = formatReadout(world, 800).scale;
  actions.zoom(-2);
  frame(1 / 60);
  assert.ok(formatReadout(world, 800).scale.zoom > initial.zoom);

  for (const [level, distance] of [
    [0, 2000],
    [0.5, Math.sqrt(2000 * 1e-12)],
    [1, 1e-12],
  ]) {
    const before = camera.zoomLevel;
    actions.scrubZoom(level);
    assert.equal(camera.zoomLevel, before);
    frame(1 / 60);
    assert.ok((camera.zoomLevel - before) * (level - camera.zoomLevel) > 0);
    for (let i = 0; i < 30; i++) frame(1 / 60);
    assert.equal(state().zoomTarget, null);
    assert.ok(Math.abs(camera.orbit[0] / distance - 1) < 1e-6);
    assert.ok(Math.abs(formatReadout(world, 800).scale.zoom - level) < 1e-6);
  }
  actions.scrubZoom(initial.zoom);
  for (let i = 0; i < 30; i++) frame(1 / 60);
  assert.equal(formatReadout(world, 800).scale.label, initial.label);
});

test('the ruler stays fixed while its label follows the center plane through zoom', (t) => {
  const { world, canvas, frame } = setup(t);
  canvas.width = 1920;
  canvas.height = 1080;
  for (const [kpc, unit] of [
    [34, 'kpc'],
    [0.2, 'pc'],
    [1e-6, 'AU'],
    [1e-10, 'km'],
  ] as const) {
    const camera = createCamera(kpc);
    world.set(OrbitCamera, camera);
    frame(0);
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
  const { camera, canvas, actions, frame, state } = setup(t);
  for (const [width, height] of [
    [1920, 1080],
    [390, 844],
  ]) {
    canvas.width = width;
    canvas.height = height;
    for (const spanKpc of [450, 20, 0.1, 1e-6, 1e-10]) {
      const previous = camera.orbit[0];
      assert.equal(actions.setView({ action: 'setView', spanKpc }), undefined);
      const goal = state().zoomTarget!;
      assert.ok(Math.abs(goal.spanKpc / spanKpc - 1) < 1e-10);
      assert.equal(camera.orbit[0], previous);
      frame(1 / 60);
      assert.ok((camera.orbit[0] - previous) * (goal.distance - camera.orbit[0]) > 0);
      for (let i = 0; i < 150; i++) frame(1 / 60);
      const view = state();
      assert.equal(view.zoomTarget, null);
      assert.equal(view.distance, goal.distance);
      const projected = (2 * view.distance) / Math.max(camera.projection[0], camera.projection[5]);
      assert.ok(Math.abs(projected / spanKpc - 1) < 1e-6);
    }
  }
});

test('agent zoom damps independently of frame rate and yields to manual zooms', (t) => {
  const { camera, actions, frame, state } = setup(t);
  for (const fps of [10, 30, 60, 120]) {
    actions.zoomTo(0);
    frame(1);
    actions.zoom(-1);
    actions.zoomTo(1);
    for (let i = 0; i < fps / 10; i++) frame(1 / fps);
    assert.ok(camera.zoomLevel > 0 && camera.zoomLevel < 0.04);
    // Repeated requests for the same destination must not restart the glide.
    actions.zoomTo(1);
    for (let i = 0; i < (4 * fps) / 10; i++) frame(1 / fps);
    const halfway = camera.zoomLevel;
    assert.ok(Math.abs(halfway - 0.5) < 1e-6);
    actions.zoomTo(0.25);
    assert.equal(camera.zoomLevel, halfway);
    for (let i = 0; i < fps; i++) {
      const before = camera.zoomLevel;
      frame(1 / fps);
      assert.ok(camera.zoomLevel <= before && camera.zoomLevel >= 0.25 - 1e-7);
    }
    assert.equal(state().zoomTarget, null);
    assert.ok(Math.abs(camera.zoomLevel - 0.25) < 1e-7);
  }
  actions.zoomTo(1);
  actions.zoom(0.1);
  assert.equal(state().zoomTarget, null);
  actions.zoomTo(1);
  actions.setZoomDirection(-1);
  assert.equal(state().zoomTarget, null);
  actions.zoomTo(1);
  actions.scrubZoom(0.4);
  assert.ok(Math.abs(state().zoomTarget!.zoomLevel - 0.4) < 1e-6);
  frame(0.5);
  assert.equal(state().zoomTarget, null);
});

test('a view command glides focus and zoom together and freezes during placement', (t) => {
  const { world, camera, actions, frame, state } = setup(t);
  world.spawn(BlackHole({ id: 1 }), Marker);
  world.spawn(BlackHole({ id: 2 }), Marker({ position: [10, 0, 0] }));
  actions.focus(2);
  frame(0);
  const start = state().zoomLevel;
  actions.setView({ action: 'setView', target: 'galaxy', spanKpc: 0.001 });
  const goal = state().zoomTarget!;
  assert.equal(state().transitioning, true);
  for (let i = 0; i < 30; i++) {
    frame(1 / 30);
    const pan = 1 - camera.target[0] / 10;
    const zoom = (camera.zoomLevel - start) / (goal.zoomLevel - start);
    assert.ok(Math.abs(pan - zoom) < 1e-6);
    if (i === 14) {
      actions.setPlacing(true);
      const before = camera.orbit[0];
      frame(1);
      assert.equal(camera.orbit[0], before);
      assert.ok(Math.abs(camera.target[0] - 5) < 1e-6);
      actions.setPlacing(false);
    }
  }
  assert.equal(camera.target[0], 0);
  assert.equal(state().distance, goal.distance);
  assert.equal(state().transitioning, false);
  actions.focus(2);
  assert.equal(state().transitioning, true);
});

test('a hidden tab commits the halo scale immediately and animates it on return', (t) => {
  const { world, actions, frame, state } = setup(t);
  world.set(Measurements, { darkMatterRadius90: 160 });
  const before = state();
  assert.equal(actions.setView({ action: 'setView', target: 'halo' }), undefined);
  const pending = observeCamera(world, true);
  assert.equal(pending.tabVisible, false);
  assert.equal(pending.transitioning, true);
  assert.equal(pending.darkMatterVisible, true);
  assert.deepEqual(pending.rendered, before.rendered);
  assert.ok(Math.abs(pending.spanKpc - 400) < 1e-8);
  assert.equal(pending.distance, pending.zoomTarget!.distance);
  assert.equal(pending.zoomLevel, pending.zoomTarget!.zoomLevel);
  assert.match(pending.transitionNote!, /switch back/i);
  assert.deepEqual(observeCamera(world, true), pending);

  actions.setPlacing(true);
  frame(1);
  assert.match(state().transitionNote!, /places a black hole/);
  actions.setPlacing(false);
  frame(0.5);
  assert.equal(state().tabVisible, true);
  assert.equal(state().distance, pending.distance);
  assert.ok(
    state().rendered.distance > before.distance && state().rendered.distance < pending.distance
  );
  frame(0.5);
  assert.deepEqual(state().rendered, pending.zoomTarget);
  assert.equal(state().distance, pending.distance);
  assert.equal(state().transitioning, false);
  assert.equal(state().transitionNote, undefined);
});

test('retargets replace the committed scale and manual input takes over from the rendered view', (t) => {
  const { actions, frame, state } = setup(t);
  actions.setView({ action: 'setView', spanKpc: 20 });
  assert.ok(Math.abs(state().spanKpc - 20) < 1e-8);
  frame(0.25);
  const during = state().rendered;
  actions.zoomTo(0.5);
  assert.equal(state().zoomLevel, 0.5);
  assert.deepEqual(state().rendered, during);
  actions.zoom(-0.1);
  assert.equal(state().zoomTarget, null);
  assert.equal(state().distance, during.distance);
  frame(1 / 60);
  assert.equal(state().distance, state().rendered.distance);
  assert.ok(state().distance < during.distance);
});

test('view presets use live radii, synchronize visibility and reject unavailable sizes atomically', (t) => {
  const { world, actions, state: view } = setup(t);
  const { setView } = actions;
  actions.focus(2);
  const original = view();
  assert.match(setView({ action: 'setView', target: 'halo' })!, /No measurable/);
  assert.match(setView({ action: 'setView', spanKpc: 1e9, darkMatterVisible: true })!, /range/);
  assert.deepEqual(view(), original);
  world.set(Measurements, { gasRadius90: 25, darkMatterRadius90: 160 });
  setView({ action: 'setView', target: 'halo' });
  assert.equal(view().focusId, 1);
  assert.equal(view().darkMatterVisible, true);
  assert.equal(formatReadout(world, 800).darkMatterVisible, true);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 400) < 1e-8);
  setView({ action: 'setView', darkMatterVisible: false });
  setView({ action: 'setView', darkMatterVisible: false });
  assert.equal(view().darkMatterVisible, false);
  assert.equal(formatReadout(world, 800).darkMatterVisible, false);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 400) < 1e-8);
  setView({ action: 'setView', target: 'galaxy' });
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 62.5) < 1e-8);
  world.set(Measurements, { stellarRadius90: 4 });
  setView({ action: 'setView', target: 'galaxy', darkMatterVisible: true });
  assert.equal(view().darkMatterVisible, true);
  assert.ok(Math.abs(view().zoomTarget!.spanKpc - 10) < 1e-8);
});

test('camera inputs cannot cut the rendered orbit, including on the first frame', (t) => {
  const { camera, actions, frame, state } = setup(t);
  const before = [...camera.orbit];
  actions.turn(0.5, 0.3);
  actions.zoomTo(0.077);
  actions.setView({ action: 'setView', spanKpc: 80 });
  const destination = state().zoomTarget!.distance;
  assert.deepEqual(camera.orbit, before);
  frame(0);
  assert.deepEqual(camera.orbit, before);
  frame(1 / 60);
  const [distance, theta, phi] = camera.orbit;
  assert.ok(distance > before[0] && distance < destination);
  assert.ok(theta > before[1] && theta < before[1] + 0.5);
  assert.ok(phi > before[2] && phi < before[2] + 0.3);
  for (let i = 0; i < 65; i++) frame(1 / 60);
  assert.equal(camera.orbit[0], destination);
  assert.equal(state().zoomTarget, null);
});

test('Klipp keeps orbit direction and projection finite at horizon scales', (t) => {
  const { world, camera, canvas, frame } = setup(t, createCamera(1e-12, 1.13, 0.82));
  canvas.height = 2;
  world.spawn(BlackHole, Marker({ position: [180, 10, -320] }));
  frame(0);
  const [distance, theta, phi] = camera.orbit;
  assert.equal(distance, 1e-12);
  assert.ok(Math.abs(camera.view[2] - Math.sin(phi) * Math.sin(theta)) < 1e-9);
  assert.ok(Math.abs(camera.view[6] - Math.cos(phi)) < 1e-9);
  assert.ok(Math.abs(camera.view[10] - Math.sin(phi) * Math.cos(theta)) < 1e-9);
  assert.ok(camera.projection.every(Number.isFinite));
});
