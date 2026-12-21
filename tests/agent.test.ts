import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { maxHoles } from '../src/agent/limits';
import { editGalaxy, observeMetrics, observeSession } from '../src/agent/observe';
import { capabilities, command } from '../src/agent/protocol';
import { relayOrigin } from '../src/agent/relay';
import { BlackHole } from '../src/black-holes/traits';
import { Acceleration, Mass, Position, Velocity } from '../src/bodies/traits';
import { temperatureOf } from '../src/cooling/rates';
import { chatLink, connectionPrompt, phoneQuestion } from '../src/frontends/webgpu/questions';
import { gasActions } from '../src/gas/actions';
import { Gas } from '../src/gas/traits';
import { VIRIAL_RADIUS } from '../src/halo/config';
import { DarkMatter } from '../src/halo/traits';
import { measureGalaxy } from '../src/measurements/systems';
import { ageStars, enrichGas } from '../src/stars/systems';
import { Star, Supernovae } from '../src/stars/traits';
import { TICK } from '../src/time/steps';
import { Active, Clock, Pace, Time } from '../src/time/traits';
import { energyOf, IONIZED_WEIGHT, NEUTRAL_WEIGHT } from '../src/units';
import { createWorld } from '../src/world';

test('a running galaxy needs no later JavaScript downloads to launch an agent', async () => {
  // Pages replaces hashed assets on each deployment. A first click hours after
  // startup must still work even if all of those files have disappeared.
  const { build } = await import('vite');
  const bundles = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: { entry: 'src/frontends/webgpu/agent.ts', formats: ['es'] },
      write: false,
      minify: false,
    },
  });
  assert.ok(Array.isArray(bundles));
  const entry = bundles[0].output.find((file) => file.type === 'chunk' && file.isEntry);
  assert.ok(entry?.type === 'chunk');
  assert.deepEqual(entry.dynamicImports, []);
});

test('every assistant and phone prompt uses the deployed session by default', () => {
  const relay = 'https://galaxy-wonder-relay-test.galaxy-wonder.workers.dev';
  assert.equal(relayOrigin(), relay);
  assert.equal(relayOrigin(''), relay);
  assert.equal(relayOrigin('https://custom.example/'), 'https://custom.example');
  assert.equal(relayOrigin('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  assert.equal(relayOrigin('off'), '');
  assert.throws(() => relayOrigin('http://example.org'));

  const link = relayOrigin() + '/s/0123456789abcdef';
  const phone = phoneQuestion(
    { elapsed: 0, gas: 0, stars: 0, darkMatter: 0, formationRate: 0, hole: undefined },
    link
  );
  assert.equal(phone, connectionPrompt(link));
  for (const prompt of [connectionPrompt(link), phone]) {
    assert.ok(prompt.includes(link));
    assert.doesNotMatch(prompt, /localhost|127\.0\.0\.1|window\.galaxy/);
    assert.equal(new URL(chatLink('chatgpt', prompt)).searchParams.get('prompt'), prompt);
    assert.equal(new URL(chatLink('claude', prompt)).searchParams.get('q'), prompt);
  }
});

test('ChatGPT asks for a fresh reading from the exact session selected by the click', () => {
  for (const origin of ['http://127.0.0.1:8787', 'https://relay.example']) {
    const link = origin + '/s/0123456789abcdef';
    const prompt = connectionPrompt(link);
    const gpt = new URL(chatLink('chatgpt', prompt));
    assert.equal(gpt.origin, 'https://chatgpt.com');
    assert.equal(gpt.searchParams.get('prompt'), prompt);
    assert.equal(prompt.split('\n')[1], link);
    assert.match(prompt, /read.*SKILL\.md/i);
    assert.match(prompt, /elapsed time.*gas mass/);
    assert.match(prompt, /only make changes I request/i);
    assert.doesNotMatch(prompt, /snapshot|window\.galaxy|setView|zoomTo|\{.*\}/i);
    const claude = new URL(chatLink('claude', prompt));
    assert.equal(claude.searchParams.get('q'), prompt);
    const next = connectionPrompt(origin + '/s/abcdef0123456789');
    assert.ok(!next.includes(link));
  }
});

test('the session guide and portable skill give executable, view-only recipes', () => {
  const skill = readFileSync('public/skills/galaxy-wonder/SKILL.md', 'utf8');
  const recipes = Array.from(skill.matchAll(/`(\{.*?\})`/g), ([, json]) =>
    command.parse(JSON.parse(json))
  );
  for (const example of Object.values(capabilities.viewGuide.examples)) {
    assert.ok(recipes.some((recipe) => isDeepStrictEqual(recipe, example)));
  }
  for (const recipe of recipes)
    assert.ok(typeof recipe === 'object' && 'action' in recipe && recipe.action === 'setView');
  assert.deepEqual(capabilities.viewGuide.examples.showDarkMatterHalo, {
    action: 'setView',
    target: 'halo',
  });
});

test('agents in a tab without a relay get the browser API instructions', () => {
  const local = connectionPrompt();
  assert.ok(local.includes('window.galaxy.query("state")'));
  assert.ok(local.includes('window.galaxy.execute(action)'));
  assert.doesNotMatch(local, /https?:/);
});

test('phone prompts use the live URL when reachable and a compact local snapshot otherwise', () => {
  const sample = {
    elapsed: 45.64,
    gas: 2e6,
    stars: 0,
    darkMatter: 1e9,
    hole: 1e5,
    formationRate: 1.5e6,
  };
  const prompt = phoneQuestion(sample);
  const remote = 'https://relay.example/s/0123456789abcdef';
  assert.ok(phoneQuestion(sample, remote).includes(remote));
  assert.doesNotMatch(phoneQuestion(sample, remote), /2000000/);
  assert.equal(phoneQuestion(sample, 'http://127.0.0.1:8787/s/0123456789abcdef'), prompt);
  assert.ok(prompt.includes('45.6 Myr'));
  assert.ok(prompt.includes('gas 2000000, stars 0, dark matter 1000000000'));
  assert.ok(prompt.includes('black hole 100000'));
  assert.ok(prompt.includes('1.5 solar masses/year'));
  assert.doesNotMatch(phoneQuestion({ ...sample, hole: undefined }), /black hole|undefined/);
});

test('the agent accepts only known commands in simulation units', () => {
  for (const input of [
    'state',
    'camera',
    'black-holes',
    { query: 'metrics', fields: ['gasMass'] },
    { query: 'metrics', fields: ['formationRate', 'supernovaePerMyr'], after: 0 },
    { action: 'setSpeed', speed: 0 },
    { action: 'setParticles', gas: 0, darkMatter: 80000 },
    { action: 'spawnBlackHole', offset: [-2, 0, 1.5], mass: 1e6, around: 1 },
    { action: 'focus', id: 2 },
    { action: 'zoomTo', level: 1 },
    { action: 'setView', darkMatterVisible: false },
    { action: 'setView', target: 'halo' },
    { action: 'setView', target: 'galaxy', spanKpc: 0.001, darkMatterVisible: true },
  ])
    assert.deepEqual(command.parse(input), input);
  for (const input of [
    'all',
    null,
    { query: 'metrics', fields: [] },
    { query: 'metrics', fields: ['due'] },
    { query: 'metrics', fields: ['gasMass', 'gasMass'] },
    { query: 'metrics', fields: ['gasMass'], after: -1 },
    { query: 'metrics', fields: ['gasMass'], after: 1.5 },
    { query: 'metrics', fields: ['gasMass'], action: 'setSpeed', speed: 0 },
    { query: 'metrics', fields: Object.keys(capabilities.metrics.fields) },
    { action: 'setSpeed', speed: 999 },
    { action: 'setSpeed', speed: '0' },
    { action: 'setParticles', darkMatter: -1 },
    { action: 'setParticles', gas: 80001 },
    { action: 'spawnBlackHole', offset: [0, Infinity, 0], mass: 1e6 },
    { action: 'spawnBlackHole', offset: [1, 0, 0], mass: 1e15 },
    { action: 'focus', id: 0 },
    { action: 'zoomTo', level: NaN },
    { action: 'setView' },
    { action: 'setView', darkMatterVisible: 1 },
    { action: 'setView', target: 'elsewhere' },
    { action: 'setView', spanKpc: 0 },
    { action: 'setView', spanKpc: Infinity },
    { action: 'setView', spanKpc: 10, level: 1 },
  ])
    assert.equal(command.safeParse(input).success, false);
});

test('agents measure all three mass profiles about the primary even with the halo hidden', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.spawn(BlackHole, Position({ x: 5 }));
  const measure = () => {
    measureGalaxy(world, true);
    return observeSession(world, 1).measurements;
  };
  const empty = measure();
  assert.equal(empty.stellarRadius90, 0);
  assert.equal(empty.gasRadius90, 0);
  assert.equal(empty.darkMatterRadius90, 0);
  assert.equal(empty.initialVirialRadius, VIRIAL_RADIUS);
  // 90% of the mass lies within the second shell despite the distant outlier.
  for (const [r, m] of [
    [1, 5],
    [2, 4],
    [100, 1],
  ]) {
    const mass = Mass({ value: m });
    world.spawn(Star, mass, Position({ x: 5 + r }), Velocity);
    world.spawn(Gas, mass, Position({ x: 5, y: 3 * r }));
    world.spawn(DarkMatter, mass, Position({ x: 5, z: 10 * r }));
  }
  const sizes = measure();
  assert.ok(Math.abs(sizes.halfMassRadius - 1) < 0.01);
  assert.ok(Math.abs(sizes.stellarRadius90 - 2) < 0.02);
  assert.ok(Math.abs(sizes.gasRadius90 - 6) < 0.04);
  assert.ok(Math.abs(sizes.darkMatterRadius90 - 20) < 0.11);
  world.query(DarkMatter).destroyAll();
  assert.equal(measure().darkMatterRadius90, 0);
});

test('repeated radius readings follow moving particles across logarithmic shell boundaries', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const body = world.spawn(DarkMatter, Position, Mass({ value: 1 }));
  for (const shell of [0, 1, 70, 450, 1022, 1023]) {
    for (const step of [0, 0.49, 0.5, 0.50000001, 0.49999999, 1]) {
      const x = Math.expm1((shell + step) / 100);
      body.set(Position, { x });
      measureGalaxy(world, true);
      const index = Math.min(1023, Math.round(100 * Math.log1p(Math.sqrt(x * x))));
      assert.equal(observeSession(world, 1).measurements.darkMatterRadius90, Math.expm1(index / 100));
    }
  }
});

test('observations use physical positions and acknowledge paused edits', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Pace, { speed: 0 });
  world.set(Time, { elapsed: 42 });
  world.spawn(BlackHole({ mass: 1e5 }), Mass({ value: 1e5 }), Position({ x: 5 }), Velocity);
  const spawn = command.parse({ action: 'spawnBlackHole', mass: 1e6, offset: [2, 1, 0] });
  assert.equal(editGalaxy(world, spawn).spawned, 2);
  editGalaxy(world, { action: 'setParticles', darkMatter: 5 });
  measureGalaxy(world, true);
  const result = observeSession(world, 8);
  assert.equal(result.elapsed, 42);
  assert.equal(result.speed, 0);
  assert.equal(result.revision, 8);
  assert.equal(result.measurements.darkMatterCount, 5);
  assert.deepEqual(result.blackHoles[1].position, [7, 1, 0]);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
  assert.ok(editGalaxy(world, { action: 'focus', id: 99 }).error);
  assert.ok(
    editGalaxy(world, { action: 'spawnBlackHole', mass: 1e6, around: 99, offset: [1, 0, 0] }).error
  );
  for (let id = 3; id <= maxHoles; id++) world.spawn(BlackHole({ id }), Position);
  assert.ok(editGalaxy(world, spawn).error);
  assert.equal(world.query(BlackHole).length, maxHoles);
});

test('agent feedback tracks grouped explosions, deposited ejecta and the recent metallicity trend', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const cloud = world.spawn(
    Gas({ metals: 0.01 }),
    Mass({ value: 10 }),
    Position,
    Velocity,
    Acceleration,
    Clock
  );
  world.spawn(
    Star({ age: 25, birthMass: 1000, metals: 0.01 }),
    Mass({ value: 1000 }),
    Position,
    Velocity,
    Clock({ end: 5 / TICK }),
    Active
  );
  gasActions(world).refreshTree();
  world.set(Time, { elapsed: 25 });
  measureGalaxy(world);
  assert.equal(observeSession(world, 0).stellarFeedback.recent, null);

  world.set(Time, { elapsed: 30, delta: 5 });
  ageStars(world);
  enrichGas(world);
  measureGalaxy(world);
  const { measurements, stellarFeedback } = observeSession(world, 1);
  const { sinceStart, recent } = stellarFeedback;
  assert.ok(recent);
  assert.equal(sinceStart.coreCollapseBursts, 1);
  assert.equal(sinceStart.coreCollapseSupernovae, 17.36);
  assert.ok(sinceStart.typeIaSupernovae > 0 && sinceStart.typeIaSupernovae < 1);
  assert.equal(sinceStart.typeIaEjecta, 1.4 * sinceStart.typeIaSupernovae);
  assert.ok(Math.abs(sinceStart.gasReturned - (measurements.gasMass - 10)) < 1e-12);
  assert.ok(Math.abs(sinceStart.metalsReturned - (measurements.gasMetalMass - 0.1)) < 1e-12);
  assert.ok(sinceStart.metalsReturned > sinceStart.newMetalsReturned);
  assert.ok(sinceStart.newMetalsReturned > sinceStart.typeIaEjecta);
  assert.equal(recent.fromMyr, 25);
  assert.equal(recent.toMyr, 30);
  assert.equal(recent.gasReturnPerMyr, sinceStart.gasReturned / 5);
  assert.equal(recent.metallicityChangePerMyr, (measurements.metallicity - 0.01) / 5);
  const feedback = observeMetrics(world, 1, {
    query: 'metrics',
    fields: ['coreCollapseBursts', 'gasReturned', 'supernovaePerMyr'],
    after: 0,
  });
  assert.deepEqual(feedback.data?.samples, [
    {
      id: 1,
      elapsed: 25,
      edited: false,
      coreCollapseBursts: 0,
      gasReturned: 0,
      supernovaePerMyr: null,
    },
    {
      id: 2,
      elapsed: 30,
      edited: false,
      coreCollapseBursts: 1,
      gasReturned: sinceStart.gasReturned,
      supernovaePerMyr: (17.36 + sinceStart.typeIaSupernovae) / 5,
    },
  ]);

  cloud.destroy();
  gasActions(world).refreshTree();
  world.set(Time, { elapsed: 35, delta: 5 });
  ageStars(world);
  enrichGas(world);
  measureGalaxy(world);
  const empty = observeSession(world, 2).stellarFeedback;
  assert.ok(empty.sinceStart.typeIaSupernovae > sinceStart.typeIaSupernovae);
  assert.equal(empty.sinceStart.typeIaEjecta, sinceStart.typeIaEjecta);
  assert.equal(empty.sinceStart.gasReturned, sinceStart.gasReturned);
  assert.equal(empty.recent?.metallicityChangePerMyr, null);

  world.set(Time, { elapsed: 40 });
  measureGalaxy(world);
  const later = observeSession(world, 3).stellarFeedback;
  assert.equal(later.recent?.fromMyr, 30);
  assert.equal(later.recent?.coreCollapseBursts, 0);
  assert.equal(later.sinceStart.coreCollapseBursts, 1);
  assert.equal(later.recent?.gasReturnPerMyr, 0);
});

test('polling returns only selected measurements and catches edits at the same time', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const poll = (after?: number) =>
    observeMetrics(world, 7, { query: 'metrics', fields: ['gasMass', 'metallicity'], after });
  assert.deepEqual(poll().data?.samples, []);
  assert.equal(poll(0).data?.truncated, false);
  world.set(Pace, { speed: 0 });
  measureGalaxy(world);
  const first = poll().data!;
  assert.deepEqual(first.samples, [
    { id: 1, elapsed: 0, edited: false, gasMass: 0, metallicity: null },
  ]);
  assert.deepEqual(first.units, {
    gasMass: 'solar masses',
    metallicity: 'gas metal mass fraction',
  });
  assert.equal(first.cursor, 1);
  assert.equal(first.speed, 0);
  assert.equal(first.revision, 7);
  assert.deepEqual(poll(first.cursor).data?.samples, []);
  const cloud = world.spawn(Gas({ metals: 0.02 }), Position, Mass({ value: 5 }));
  measureGalaxy(world, true);
  cloud.set(Mass, { value: 10 });
  measureGalaxy(world, true);
  const next = poll(first.cursor).data!;
  assert.deepEqual(next.samples, [
    { id: 2, elapsed: 0, edited: true, gasMass: 5, metallicity: 0.02 },
    { id: 3, elapsed: 0, edited: true, gasMass: 10, metallicity: 0.02 },
  ]);
  assert.equal(next.cursor, 3);
  const { measurements } = observeSession(world, 7);
  assert.equal(measurements.cursor, next.cursor);
  assert.equal(measurements.sampledAtMyr, 0);
  assert.equal(measurements.meanStellarAgeMyr, null);
  assert.deepEqual(poll().data?.samples, next.samples.slice(-1));
  assert.equal(poll(0).data?.samples.length, 3);
  assert.ok(poll(4).error);
});

test('metric history is bounded and reports missed samples independently for each reader', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const capacity = capabilities.metrics.maxSamples;
  for (let elapsed = 0; elapsed < capacity + 2; elapsed++) {
    world.set(Time, { elapsed });
    measureGalaxy(world);
  }
  const poll = (after: number) =>
    observeMetrics(world, 1, { query: 'metrics', fields: ['stellarMass'], after }).data!;
  const late = poll(1);
  assert.equal(late.truncated, true);
  assert.equal(late.samples.length, capacity);
  assert.equal(late.samples[0].id, 3);
  assert.equal(poll(2).truncated, false);
  assert.deepEqual(poll(3).samples, late.samples.slice(1));
  assert.deepEqual(poll(late.cursor).samples, []);
  assert.deepEqual(poll(late.cursor - 1).samples, late.samples.slice(-1));
});

test('gas temperatures follow changes to either input, mass and row ownership', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const cool = energyOf(8000, NEUTRAL_WEIGHT);
  const hot = energyOf(3e6, IONIZED_WEIGHT);
  const cloud = world.spawn(Gas({ density: 1e8, energy: cool }), Position, Mass({ value: 1 }));
  const read = () => {
    measureGalaxy(world, true);
    return observeSession(world, 1).measurements;
  };
  assert.equal(read().meanGasTemperatureK, temperatureOf(1e8, cool));
  cloud.set(Gas, { density: 100 });
  assert.notEqual(temperatureOf(100, cool), temperatureOf(1e8, cool));
  assert.equal(read().meanGasTemperatureK, temperatureOf(100, cool));
  cloud.set(Gas, { energy: hot });
  assert.equal(read().hotGasMass, 1);
  cloud.set(Mass, { value: 3 });
  assert.equal(read().hotGasMass, 3);
  world.spawn(Gas({ density: 100, energy: cool }), Position, Mass({ value: 1 }), Velocity);
  assert.equal(read().meanGasTemperatureK, (3 * temperatureOf(100, hot) + temperatureOf(100, cool)) / 4);
  cloud.destroy();
  const remaining = read();
  assert.equal(remaining.meanGasTemperatureK, temperatureOf(100, cool));
  assert.equal(remaining.hotGasMass, 0);
});

test('aging across stellar tables emits only new bursts and clears them on a zero step', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const old = world.spawn(Star({ age: 30, birthMass: 8 }), Position);
  world.spawn(Star({ age: 29, birthMass: 10 }), Position({ x: 1 }));
  world.spawn(Star({ age: 29.5, birthMass: 12 }), Position({ z: 2 }), Velocity);
  world.set(Time, { delta: 1 });
  ageStars(world);
  assert.equal(old.get(Star)!.age, 31);
  assert.deepEqual(world.get(Supernovae)!.slice().sort((a, b) => a.mass - b.mass), [
    { x: 1, y: 0, z: 0, mass: 10 },
    { x: 0, y: 0, z: 2, mass: 12 },
  ]);
  world.set(Time, { delta: 0 });
  ageStars(world);
  assert.deepEqual(world.get(Supernovae), []);
  assert.equal(observeSession(world, 1).stellarFeedback.sinceStart.coreCollapseBursts, 2);
});

test('galaxy readings weight temperature and stellar age by current mass and sum black hole activity', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const cool = energyOf(8000, NEUTRAL_WEIGHT);
  const hot = energyOf(3e6, IONIZED_WEIGHT);
  world.spawn(Gas({ density: 1e8, energy: cool }), Position, Mass({ value: 3 }));
  world.spawn(Gas({ density: 1e8, energy: hot }), Position, Mass({ value: 1 }));
  world.spawn(Star({ age: 5, birthMass: 12 }), Mass({ value: 9 }), Position, Velocity);
  world.spawn(Star({ age: 10, birthMass: 6 }), Mass({ value: 3 }), Position, Velocity);
  world.spawn(BlackHole({ id: 1, mass: 1e6, accretionRate: 2 }), Position);
  world.spawn(BlackHole({ id: 2, mass: 2e6, accretionRate: 4 }), Position);
  world.set(Time, { elapsed: 20 });
  measureGalaxy(world);
  const { measurements } = observeSession(world, 1);
  const temperature = (3 * temperatureOf(1e8, cool) + temperatureOf(1e8, hot)) / 4;
  assert.equal(measurements.meanGasTemperatureK, temperature);
  assert.equal(measurements.hotGasMass, 1);
  assert.equal(measurements.meanStellarAgeMyr, 6.25);
  assert.equal(measurements.youngStellarMass, 9);
  assert.equal(measurements.formationRate, 1.2);
  assert.equal(measurements.blackHoleCount, 2);
  assert.equal(measurements.blackHoleMass, 3e6);
  assert.equal(measurements.blackHoleAccretionRate, 6);
});
