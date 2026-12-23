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
import { tourStops } from '../src/agent/limits';
import type { Command } from '../src/agent/protocol';
import type { Renderer } from '../src/frontends/webgpu/renderer';
import { aimAt } from '../src/frontends/webgpu/anatomy';
import { highlight, ringView } from '../src/frontends/webgpu/highlights';
import { placeWords } from '../src/frontends/webgpu/rings';
import { narrate, startTour, visit } from '../src/frontends/webgpu/tour';
import { Caption, Highlights, Marker, WebGPURenderer } from '../src/frontends/webgpu/traits';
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

test('one command frames a target from an angle and rings only that', (t) => {
  const { world, actions, state } = setup(t);
  world.add(Highlights);
  world.set(Measurements, { gasRadius90: 25, darkMatterRadius90: 160 });
  highlight(world, { action: 'highlight', target: 'gas' });
  const halo = { action: 'setView', target: 'halo', tiltDegrees: 90, highlight: true } as const;
  assert.equal(actions.setView(halo), undefined);
  assert.equal(ringView(world, halo), undefined);
  assert.deepEqual(state().highlights.map(({ target }) => target), ['darkMatter']);
  assert.ok(Math.abs(state().spanKpc - 400) < 1e-8);
  assert.equal(state().tiltDegrees, 90);
  // Before any stars form, the galaxy is its gas.
  const galaxy = { action: 'setView', target: 'galaxy', highlight: true, label: 'Here' } as const;
  for (const [stellarRadius90, target] of [
    [0, 'gas'],
    [4, 'stars'],
  ] as const) {
    world.set(Measurements, { stellarRadius90 });
    actions.setView(galaxy);
    assert.equal(ringView(world, galaxy), undefined);
    assert.deepEqual(
      state().highlights.map((one) => [one.target, one.label]),
      [[target, 'Here']]
    );
  }
});

test('a tour frames, labels and explains each stop, and keeps its place', (t) => {
  const { world, state } = setup(t);
  world.add(Highlights, Caption);
  world.spawn(BlackHole({ id: 1, mass: 2e5, gravitationalRadius: 1e-11 }), Marker);
  world.set(Measurements, {
    gasMass: 1.5e11,
    darkMatterMass: 8.4e11,
    gasRadius90: 160,
    darkMatterRadius90: 165,
  });
  const go = (stop: 'next' | 'back' | 'end' | number, caption?: string) => {
    visit(world, { action: 'tour', stop, caption });
    return state().tour;
  };
  const labels = () => state().highlights.map(({ target }) => target);
  const card = () => formatReadout(world, 800).caption;
  assert.equal(state().tour, null);
  assert.equal(card(), undefined);

  assert.deepEqual([go('next')?.number, labels()], [1, ['darkMatter']]);
  assert.match(card()!.text, /840 billion suns of dark matter, 5\.6 times/);
  assert.ok(state().darkMatterVisible);
  // Most of the gas is too thin to see, so this stays close and clears the last ring.
  assert.deepEqual([go('next')?.title, labels()], ['The gas', []]);
  assert.ok(Math.abs(state().spanKpc - 25) < 1e-6);
  assert.ok(!state().darkMatterVisible);
  // Before any stars form, look closer at where they will and leave out the views of them.
  assert.deepEqual([go('next')?.number, state().tour?.title], [3, 'Gas falling in']);
  assert.match(card()!.text, /no stars yet.*first ones will light up here/);
  assert.ok(Math.abs(state().spanKpc - 8) < 1e-6);
  assert.deepEqual(state().tour?.stops.slice(3), ['The black hole', 'Light from behind']);
  // They can light up while the tour is on. The next tour then has more to show.
  world.set(Measurements, { stellarMass: 3e9, stellarRadius90: 4, stellarThickness: 0.15 });
  go(3);
  assert.doesNotMatch(card()!.text, /no stars yet/i);
  startTour(world, { action: 'startTour' });
  assert.equal(state().tour?.stops.length, 6);
  go('next');
  assert.deepEqual([go('next')?.number, labels()], [3, ['stars']]);
  assert.match(card()!.text, /3 billion suns of stars/);
  assert.equal(go('next')?.number, 4);
  assert.equal(state().tiltDegrees, 90);
  assert.match(card()!.text, /thin disk/);

  // A question in between pauses the tour. Its buttons stay, so the user can always go on.
  narrate(world, 'Here is where you live.');
  assert.equal(card()!.text, 'Here is where you live.');
  assert.deepEqual([card()!.number, card()!.paused], [4, true]);
  assert.equal(state().tour?.caption, undefined);
  narrate(world);
  assert.equal(card()!.title, 'Tour paused');
  assert.equal(state().tour?.number, 4);
  assert.equal(go('next')?.title, 'The black hole');
  assert.equal(labels().length, 6);
  assert.match(card()!.text, /200 thousand suns/);
  assert.deepEqual([go('next', 'In my own words')?.number, labels()], [6, ['farSide']]);
  assert.equal(card()!.text, 'In my own words');
  // The last stop leads out, without moving the camera.
  const { spanKpc } = state();
  assert.equal(go('next'), null);
  assert.deepEqual([card(), labels(), state().spanKpc], [undefined, [], spanKpc]);
  assert.equal(go(6)?.number, 6);
  assert.equal(go('end'), null);
  // A chat says which stop it left off at. If the user pressed on without it, it catches up.
  const after = (number: number) => {
    visit(world, { action: 'tour', stop: 'next', after: number });
    return state().tour?.number;
  };
  assert.equal(after(1), 2);
  go('next');
  assert.equal(after(2), 4);
  go('end');
  assert.equal(after(2), 3);
  // It has not told the user about the last stop yet, so that is as far as it goes.
  go(6);
  assert.equal(after(2), 6);
  go('end');
  narrate(world, 'No tour here.');
  assert.deepEqual(card(), { text: 'No tour here.' });
  narrate(world);
  assert.equal(card(), undefined);

  // An edit can empty the galaxy. Every stop still says something true.
  world.set(Measurements, {
    gasMass: 0,
    darkMatterMass: 0,
    stellarMass: 0,
    gasRadius90: 0,
    darkMatterRadius90: 0,
    stellarRadius90: 0,
  });
  for (let i = 0; i < 6; i++) {
    go('next');
    assert.doesNotMatch(card()!.text, /undefined|NaN|null|Infinity/);
  }
  assert.equal(state().tour?.number, 6);
});

test('an agent leads its own tour with the same card, buttons and pauses', (t) => {
  const { world, state } = setup(t);
  world.add(Highlights, Caption);
  world.spawn(BlackHole({ id: 1, mass: 2e5, gravitationalRadius: 1e-11 }), Marker);
  world.set(Measurements, { stellarRadius90: 4, darkMatterRadius90: 165 });
  const card = () => formatReadout(world, 800).caption;
  const start = (...views: Extract<Command, { action: 'setView' | 'highlight' }>[]) =>
    startTour(world, {
      action: 'startTour',
      stops: views.map((view, i) => ({
        title: 'Part ' + (i + 1),
        view: { ...view, caption: 'About part ' + (i + 1) },
      })),
    });
  const next = () => visit(world, { action: 'tour', stop: 'next' });

  assert.equal(
    start(
      { action: 'setView', target: 'halo', highlight: true, label: 'Unseen' },
      { action: 'highlight', target: 'stars' },
      { action: 'highlight', target: 'shadow', label: 'No way out' }
    ),
    undefined
  );
  assert.partialDeepStrictEqual(card(), { number: 1, of: 3, title: 'Part 1', text: 'About part 1' });
  assert.deepEqual(state().tour?.stops, ['Part 1', 'Part 2', 'Part 3']);
  assert.equal(state().highlights[0].label, 'Unseen');
  assert.ok(state().darkMatterVisible);
  // Each stop starts clean, whatever the one before it left on screen.
  next();
  assert.ok(!state().darkMatterVisible);
  assert.deepEqual(state().highlights.map(({ target }) => target), ['stars']);
  narrate(world);
  assert.deepEqual([card()!.title, card()!.number, card()!.of], ['Tour paused', 2, 3]);
  next();
  assert.equal(state().highlights[0].label, 'No way out');
  assert.match(visit(world, { action: 'tour', stop: 4 })!, /3 stops/);
  next();
  assert.equal(state().tour, null);
  // After closing it, a chat can still go on from the stop it remembers.
  visit(world, { action: 'tour', stop: 'next', after: 1 });
  assert.equal(state().tour?.title, 'Part 2');

  // Mistakes surface at the start, and leave the tour in progress alone.
  assert.match(start({ action: 'setView', spanKpc: 1e9 })!, /^Stop 1: spanKpc/);
  const lost = { action: 'highlight', target: 'anatomy', id: 7 } as const;
  assert.match(start({ action: 'highlight', target: 'stars' }, lost)!, /^Stop 2: .*black hole 7/);
  assert.equal(state().tour?.title, 'Part 2');
  // Nothing may promise stars before they form, or after an edit takes them away.
  world.set(Measurements, { stellarRadius90: 0 });
  assert.match(visit(world, { action: 'tour', stop: 2 })!, /view did not work.*no stars/);
  assert.match(start({ action: 'highlight', target: 'stars' })!, /^Stop 1: .*no stars.*gas/);

  // Or it chooses each stop as the conversation goes, and the user can look back.
  const lead = (stop: (typeof tourStops)[number]) => visit(world, { action: 'tour', stop });
  visit(world, { action: 'tour', stop: 'end' });
  lead('disk');
  assert.deepEqual([card()!.number, card()!.leading], [1, true]);
  lead('shadow');
  assert.deepEqual(state().tour?.stops, ['The swirling disk', 'The shadow']);
  assert.match(visit(world, { action: 'tour', stop: 'next' })!, /leading this tour/);
  visit(world, { action: 'tour', stop: 'back' });
  assert.equal(state().tour?.title, 'The swirling disk');
  next();
  assert.equal(state().tour?.title, 'The shadow');
  lead('disk');
  assert.deepEqual([state().tour?.number, state().tour?.stops.length], [1, 2]);
  world.set(Measurements, { gasMass: 0, stellarMass: 0, formationRate: 0, darkMatterMass: 0 });
  for (const stop of tourStops) {
    lead(stop);
    assert.doesNotMatch(card()!.text, /undefined|NaN|null|Infinity/);
    assert.ok(card()!.text.length <= 280);
  }
  assert.equal(startTour(world, { action: 'startTour' }), undefined);
  assert.deepEqual(state().tour?.stops, ['The black hole', 'Light from behind']);
});

test('a requested tilt glides to face-on or edge-on, and a drag takes over', (t) => {
  const { actions, frame, state, camera } = setup(t);
  frame(0);
  for (const tiltDegrees of [90, 0]) {
    const before = state().phi;
    assert.equal(actions.setView({ action: 'setView', tiltDegrees }), undefined);
    assert.equal(state().tiltDegrees, tiltDegrees);
    assert.equal(state().phi, before);
    assert.ok(state().transitioning);
    frame(1 / 60);
    assert.ok(Math.abs(state().phi - before) < 0.2);
    for (let i = 0; i < 180; i++) frame(1 / 60);
    assert.ok(Math.abs((state().phi * 180) / Math.PI - tiltDegrees) < 0.5, String(state().phi));
    assert.equal(state().transitioning, false);
    assert.ok(camera.view.every(Number.isFinite));
  }
  actions.setView({ action: 'setView', tiltDegrees: 90 });
  frame(1 / 60);
  actions.turn(0, 0.1);
  frame(1 / 60);
  assert.notEqual(state().tiltDegrees, 90);
});

test('rings enclose the measured radius on screen and stay in view until removed', (t) => {
  const { world, frame, state } = setup(t, createCamera(100, 0, Math.PI / 2));
  world.add(Highlights);
  world.spawn(BlackHole, Marker);
  frame(0);
  const rings = () => formatReadout(world, 800).highlights;
  assert.ok(highlight(world, { action: 'highlight', target: 'stars' }));
  assert.deepEqual(rings(), []);

  world.set(Measurements, { stellarRadius90: 5, darkMatterRadius90: 200 });
  assert.equal(highlight(world, { action: 'highlight', target: 'stars' }), undefined);
  const span = state().spanKpc;
  let [ring] = rings();
  assert.equal(ring.label, '90% of the stars within 5 kpc');
  assert.ok(Math.abs(ring.x - 0.5) < 1e-9 && Math.abs(ring.y - 0.5) < 1e-9);
  assert.ok(Math.abs(ring.size - 10 / span) < 0.01);

  // A ring grows with its measurement, and a second request replaces it.
  world.set(Measurements, { stellarRadius90: 10 });
  assert.ok(Math.abs(rings()[0].size / ring.size - 2) < 0.02);
  highlight(world, { action: 'highlight', target: 'stars', radiusKpc: 5, label: 'Look here' });
  [ring] = rings();
  assert.equal(rings().length, 1);
  assert.equal(ring.label, 'Look here');
  assert.equal(state().spanKpc, span);

  highlight(world, { action: 'highlight', target: 'darkMatter' });
  assert.ok(state().darkMatterVisible);
  assert.ok(state().spanKpc > 400);
  for (let i = 0; i < 90; i++) frame(1 / 60);
  assert.ok(rings().every((each) => each.visible && each.size < 1));
  assert.equal(state().highlights.length, 2);
  highlight(world, { action: 'highlight', target: 'none' });
  assert.deepEqual(rings(), []);
});

test('labels land on each part of a black hole after its gravity bends the light', (t) => {
  // Aimed by the same equation as the shader. Far from the hole, light travels straight.
  assert.ok(Math.abs(aimAt(500, Math.PI / 2, 1e6) / 500 - 1) < 0.01);
  // Seen face-on, the innermost stable orbit looks about a sixth wider than it is.
  assert.ok(Math.abs(aimAt(6, Math.PI / 2, 1e4) - 7) < 0.3);

  // Nearly edge-on, with the disk's axis up and its gas turning toward us on one side.
  const { world, canvas, camera, actions, frame, state } = setup(
    t,
    createCamera(1e-8, 0, (80 * Math.PI) / 180)
  );
  world.add(Highlights);
  world.spawn(BlackHole({ gravitationalRadius: 1e-10, diskAxis: [0, 1, 0] }), Marker);
  frame(0);
  assert.equal(state().diskInclination, 80);
  assert.equal(highlight(world, { action: 'highlight', target: 'anatomy' }), undefined);
  assert.equal(state().highlights.length, 6);
  const shown = formatReadout(world, 800).highlights;
  const outline = shown.find(({ callout }) => !callout)!;
  const at = Object.fromEntries(shown.filter((one) => one.callout).map((one) => [one.target, one]));
  const radius = outline.size / 2;
  const away = ({ x, y }: { x: number; y: number }) => Math.hypot(x - 0.5, y - 0.5) / radius;
  assert.ok(away(at.shadow) < 0.9);
  assert.ok(away(at.photonRing) > 1 && away(at.photonRing) < 1.05);
  // Without bending, the far side would hide behind the shadow at a height of 9 cos 80° = 1.6.
  assert.ok(at.farSide.y < 0.5 - radius && Math.abs(at.farSide.x - 0.5) < 1e-6);
  assert.ok(at.disk.y > 0.5);
  // The axis points up, so gas on the left comes toward us and gas on the right recedes.
  assert.ok(at.brightSide.x < 0.5 && at.innerEdge.x > 0.5);

  const leaning = () => {
    const [, theta, phi] = camera.orbit;
    const [x, y, z] = world.queryFirst(BlackHole)!.get(BlackHole)!.diskAxis;
    const cosine =
      x * Math.sin(phi) * Math.sin(theta) + y * Math.cos(phi) + z * Math.sin(phi) * Math.cos(theta);
    return (Math.acos(Math.abs(cosine)) * 180) / Math.PI;
  };
  // Whichever way the disk leans, the shot shows the arch at the top and then holds still.
  const settle = () => {
    for (let i = 0; i < 240; i++) frame(1 / 60);
  };
  // Words never share a spot or leave the screen, on a desktop or a phone.
  for (const [width, height] of [
    [390, 844],
    [1200, 800],
  ]) {
    Object.assign(canvas, { width, height });
    highlight(world, { action: 'highlight', target: 'anatomy' });
    settle();
    const words = [...placeWords(formatReadout(world, height).highlights, width, height).values()];
    assert.equal(words.length, 6);
    assert.equal(new Set(words.map(({ y, left }) => left + ' ' + y)).size, 6);
    // On a phone the tour card fills the bottom.
    const bottom = width < 700 ? height - 250 : height;
    assert.ok(words.every(({ x, y }) => x >= 0 && x < width && y > 0 && y < bottom));
  }
  for (const diskAxis of [
    [0, 1, 0],
    [0.6, 0.8, 0],
    [0, -0.6, 0.8],
    [-0.99, 0.1, 0.1],
  ] as [number, number, number][]) {
    const length = Math.hypot(...diskAxis);
    world.queryFirst(BlackHole)!.set(BlackHole, {
      diskAxis: diskAxis.map((value) => value / length) as [number, number, number],
    });
    highlight(world, { action: 'highlight', target: 'anatomy' });
    // The reply describes the shot it asked for, not the one it is leaving.
    assert.equal(state().diskInclination, 78);
    settle();
    assert.ok(Math.abs(leaning() - 78) <= 1, String(leaning()));
    const placed = formatReadout(world, 800).highlights;
    const arch = placed.find((one) => one.target === 'farSide')!;
    const edge = 0.5 - placed.find(({ callout }) => !callout)!.size / 2;
    assert.ok(Math.abs(arch.x - 0.5) < 0.02 && arch.y < edge, JSON.stringify(arch));
    const { theta } = state();
    frame(1);
    assert.ok(Math.abs(state().theta - theta) < 1e-3);
    assert.equal(state().transitioning, false);
  }

  // The disk keeps swinging as gas falls in, and the shot goes with it.
  for (let i = 0; i < 300; i++) {
    const angle = 0.3 + (i / 300) * 0.7;
    world
      .queryFirst(BlackHole)!
      .set(BlackHole, { diskAxis: [Math.sin(angle), Math.cos(angle), 0] });
    frame(1 / 60);
  }
  assert.ok(Math.abs(leaning() - 78) < 5, String(leaning()));
  assert.equal(state().transitioning, false);
  // A drag takes the camera back.
  actions.turn(0.4, 0);
  settle();
  const released = camera.orbit[1];
  world.queryFirst(BlackHole)!.set(BlackHole, { diskAxis: [0, 1, 0] });
  settle();
  assert.ok(Math.abs(camera.orbit[1] - released) < 1e-3);
  highlight(world, { action: 'highlight', target: 'anatomy' });
  settle();
  // Pointing to one part out of all six leaves that one. A second joins it.
  highlight(world, { action: 'highlight', target: 'shadow' });
  assert.deepEqual(state().highlights.map(({ target }) => target), ['shadow']);
  highlight(world, { action: 'highlight', target: 'disk' });
  assert.deepEqual(state().highlights.map(({ target }) => target), ['shadow', 'disk']);

  // One part keeps its own words and leaves a close-up where it is.
  const { spanKpc, theta: held } = state();
  highlight(world, { action: 'highlight', target: 'none' });
  frame(1);
  frame(1);
  assert.notEqual(state().theta, held);
  highlight(world, { action: 'highlight', target: 'farSide', label: 'Behind the hole' });
  assert.deepEqual(state().highlights, [{ target: 'farSide', id: 1, label: 'Behind the hole' }]);
  assert.equal(state().spanKpc, spanKpc);
  assert.ok(highlight(world, { action: 'highlight', target: 'disk', id: 2 }));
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
