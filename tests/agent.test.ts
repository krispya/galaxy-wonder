import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { maxHoles } from '../src/agent/limits';
import { editGalaxy, observeSession } from '../src/agent/observe';
import { capabilities, command } from '../src/agent/protocol';
import { relayOrigin } from '../src/agent/relay';
import { BlackHole } from '../src/black-holes/traits';
import { Mass, Position, Velocity } from '../src/bodies/traits';
import { chatLink, connectionPrompt, phoneQuestion } from '../src/frontends/webgpu/questions';
import { Gas } from '../src/gas/traits';
import { VIRIAL_RADIUS } from '../src/halo/config';
import { DarkMatter } from '../src/halo/traits';
import { measureGalaxy } from '../src/measurements/systems';
import { Star } from '../src/stars/traits';
import { Pace, Time } from '../src/time/traits';
import { createWorld } from '../src/world';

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
    assert.ok(typeof recipe === 'object' && recipe.action === 'setView');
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
