import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { maxHoles } from '../src/agent/limits';
import { facts, legend, stage } from '../src/agent/describe';
import { address, links, readAddress, reply } from '../src/agent/links';
import { editGalaxy, observeMetrics, observeSession } from '../src/agent/observe';
import { capabilities, type Command, command, show } from '../src/agent/protocol';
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
    // Every page a chat opens before it can answer costs the user several seconds.
    assert.doesNotMatch(prompt, /SKILL/);
    assert.match(prompt, /every message, even just “next”, by opening one link/);
    assert.match(prompt, /elapsed time.*gas mass/);
    assert.match(prompt, /only change the simulation itself when I ask/i);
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
  const examples = Array.from(skill.matchAll(/```json\n(.*?)```/gs), ([, json]) => JSON.parse(json));
  assert.ok(examples.some(({ action }) => action === 'startTour'));
  for (const recipe of [...recipes, ...examples]) assert.ok(show.safeParse(recipe).success);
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

function open(end: string) {
  const url = new URL('https://relay.example/' + end);
  return readAddress(url.pathname.slice(1), url.searchParams);
}

test('every command survives the trip through an address, under the same rules as a POST', () => {
  for (const value of [
    'state',
    { query: 'metrics', fields: ['gasMass', 'formationRate'], after: 0 },
    { action: 'setSpeed', speed: 0.25 },
    { action: 'setParticles', gas: 0, darkMatter: 80000 },
    { action: 'spawnBlackHole', offset: [-2, 0, 1.5], mass: 1e6, around: 1, infall: false },
    { action: 'focus', id: 2 },
    { action: 'zoomTo', level: 1 },
    { action: 'setView', target: 'galaxy', spanKpc: 1e-7, darkMatterVisible: true, tiltDegrees: 90 },
    { action: 'setView', target: 'halo', highlight: true, label: 'Dark matter, unseen' },
    { action: 'setView', target: 'gas', caption: 'Where stars come from: gas & gravity' },
    { action: 'setView', target: 'gas', caption: '2026' },
    { action: 'tour', stop: 'next' },
    { action: 'tour', stop: 'next', after: 2 },
    { action: 'tour', stop: 'photonRing', caption: 'Light that went around' },
    { action: 'tour', stop: 6, caption: 'Light from behind' },
    { action: 'startTour' },
    {
      action: 'startTour',
      stops: [
        { title: '1', view: { action: 'setView', target: 'gas', caption: 'Gas & dust, 100% real' } },
        { title: 'Où?', view: { action: 'highlight', target: 'shadow', id: 1, caption: '“Here”' } },
      ],
    },
    { action: 'highlight', target: 'blackHole', id: 2 },
    { action: 'highlight', target: 'stars', label: '90% of stars, about 5 kpc & growing' },
    { action: 'highlight', target: 'gas', label: '42' },
  ] as Command[])
    assert.deepEqual(open(address(value)), { command: value });
  for (const end of [
    'eval',
    'setSpeed',
    'setSpeed?speed=',
    'setSpeed?speed=999',
    'setSpeed?speed=1&speed=2',
    'setSpeed?speed=1&action=focus',
    'setView?target=halo&extra=1',
    'spawnBlackHole?mass=1000000&offset=1,,0',
    'spawnBlackHole?mass=1000000&offset=0,0,0',
    'metrics?fields=due',
    'setView?spanKpc=5&highlight=true',
    'setView?target=gas&label=No%20ring',
    'tour',
    'tour?stop=pluto',
    'tour?stop=0',
    'tour?stop=back&after=2',
    'startTour?stops=',
    'startTour?stops=[]',
    'startTour?stops=[{"title":"No view"}]',
    'startTour?stops=[{"title":"No words","view":{"action":"setView","target":"gas"}}]',
    'startTour?stops=[{"title":"Nothing","view":{"action":"highlight","target":"none","caption":"?"}}]',
    'startTour?stops=[{"title":"An edit","view":{"action":"setSpeed","speed":0,"caption":"Stop"}}]',
    'tour?stop=end&caption=Bye',
    'highlight?target=stars&id=2',
    'highlight?target=gas&label=' + 'x'.repeat(81),
  ])
    assert.ok(open(end).error, end);
  assert.match(open('setSpeed?speed=999').error!, /^speed: /);
  assert.match(open('setView').error!, /tiltDegrees/);
});

test('every listed address works, and tabs are only offered what they can draw', () => {
  const base = 'https://relay.example/s/0123456789abcdef';
  const camera = {
    focusId: 1,
    spanKpc: 30,
    minSpanKpc: 1e-12,
    maxSpanKpc: 1800,
    darkMatterVisible: true,
  };
  const seen = {
    speed: 1,
    measurements: { gasCount: 40000, darkMatterCount: 40000 },
    blackHoles: [
      { id: 1, mass: 1e6, gravitationalRadius: 5e-11 },
      { id: 2, mass: 1e6, gravitationalRadius: 5e-11 },
    ],
  };
  const old = links(base, { ...seen, camera });
  assert.doesNotMatch(JSON.stringify(old), /highlight|tilt/);
  const next = links(base, { ...seen, camera: { ...camera, tiltDegrees: 69, highlights: [] } });
  for (const link of Object.values({ ...old, ...next, ...links(base) })) {
    assert.ok(link.startsWith(base + '/do/'));
    const url = new URL(link);
    assert.ok(readAddress(url.pathname.split('/').at(-1)!, url.searchParams).command, link);
  }
  assert.ok(next['Hide dark matter without moving']);
  assert.ok(next['Center on black hole 2'] && !next['Center on black hole 1']);
  assert.ok(next['Pause'] && next['Speed up to 5 Myr per second'] && !next['Run at 1 Myr per second']);
  assert.ok(links(base, { ...seen, speed: 0 })['Run at 1 Myr per second']);
  assert.ok(!next['Remove all rings and labels']);
  // Nothing has formed yet, so there is nothing to ring but the black holes.
  assert.ok(!next['Add a ring around the stars'] && next['Mark where black hole 1 is']);
  const measured = { ...seen.measurements, stellarRadius90: 5 };
  const grown = links(base, { measurements: measured, camera: { ...camera, highlights: [] } });
  assert.ok(grown['Add a ring around the stars'] && !grown['Add a ring around the gas']);
});

test('one short reply is enough to answer with', () => {
  const base = 'https://galaxy-wonder-relay-test.galaxy-wonder.workers.dev/s/0123456789abcdef';
  const seen = {
    elapsed: 104.43359375,
    speed: 1,
    measurements: {
      gasCount: 39914,
      darkMatterCount: 40000,
      starCount: 85,
      gasMass: 157139750826.0306,
      hotGasMass: 3377032197.000321,
      metallicity: 0.00001298687718302702,
      stellarMass: 280555350.94029695,
      meanStellarAgeMyr: 18.707526560384427,
      formationRate: 11519884.89730202,
      darkMatterMass: 842575758217.4557,
      blackHoleMass: 170641.76238816744,
      stellarRadius90: 0.9542373206359396,
      gasRadius90: 164.67035487372974,
      darkMatterRadius90: 166.3353696211041,
      stellarThickness: 0.33097004003718655,
      gasThickness: 0.7,
    },
    stellarFeedback: { recent: { supernovaePerMyr: 101661.49661495454 } },
    blackHoles: [
      {
        id: 1,
        mass: 170692.268,
        gravitationalRadius: 8.168335e-12,
        eddingtonRatio: 0.0631416,
        nuclearMass: 9683412.77,
      },
    ],
    camera: {
      focusId: 1,
      spanKpc: 30,
      minSpanKpc: 1e-12,
      maxSpanKpc: 1800,
      darkMatterVisible: false,
      tabVisible: true,
      tiltDegrees: 90,
      highlights: [{ target: 'stars', label: 'my stars' }],
    },
  };
  const said = facts(seen).join('\n');
  for (const fact of [
    /104 million years \(104\.4 Myr\)/,
    /157 billion suns/,
    /165 kpc \(537 thousand light-years\)/,
    /281 million suns/,
    /thick, puffy disk \(thickness 0\.33, where a pancake is under 0\.2 and a perfect ball is 0\.71\)/,
    /forms a round ball/,
    /still settling/,
    /11\.5 suns per year/,
    /one supernova every 9\.84 years/,
    /5\.35 times everything else combined and 84% of all the mass/,
    /171 thousand suns.*1\.01 million km across.*2\.62 million km across, 1\.88 times the width of the Sun/,
    /6\.3% of the Eddington limit/,
    /its nucleus, add up to 9\.68 million suns/,
    /Stage: the first stars\./,
  ])
    assert.match(said, fact);
  // No number should need rounding before it reaches the user.
  assert.doesNotMatch(said, /\d\.\d{5,}|e[+-]\d|NaN|undefined|null/);

  const shown = reply(base, seen, true);
  assert.match(shown.done!, /on the user’s screen/);
  assert.equal(Object.keys(shown)[0], 'done');
  assert.match(shown.onScreen!.join(' '), /my stars \(gold\)/);
  assert.ok(JSON.stringify(shown).length < 6500, String(JSON.stringify(shown).length));
  // The likeliest questions each take one address.
  for (const name of [
    'Show whether the galaxy is flat or round, edge-on',
    'Show the dark matter halo',
    'Zoom in on black hole 1 and label its parts',
  ] as const)
    assert.match(shown.next[name], /highlight/);

  const near = { ...seen, camera: { ...seen.camera, spanKpc: 4e-10 } };
  assert.match(legend(near)!.join(' '), /Well fed/);
  const starved = [{ ...seen.blackHoles[0], eddingtonRatio: 0.001 }];
  assert.match(legend({ ...near, blackHoles: starved })!.join(' '), /Starved/);
  assert.ok(shown.next['Zoom in and point to the arch of light over the black hole']);
  assert.ok(links(base, near)['Point to the arch of light over the black hole']);

  // A tour moves one stop per message, since each link changes the screen at once.
  const stops = ['The halo', 'The gas', 'The stars'];
  const touring = (number: number, caption?: string) =>
    reply(
      base,
      { ...seen, camera: { ...seen.camera, tour: { title: stops[number - 1], number, stops, caption } } },
      true
    );
  assert.equal(shown.next['Start the standard tour'], undefined);
  const connected = reply(base, { ...seen, camera: { ...seen.camera, tour: null } }, false);
  assert.match(connected.next['Start the standard tour'], /startTour$/);
  assert.match(connected.next['Open stop 2 of the standard tour, The gas'], /tour\?stop=next&after=1$/);
  // The example an agent is told to copy has to work as it stands.
  const [example] = connected.ifTheyWantATour!.join(' ').match(/startTour\?stops=.*?\}\}\]/)!;
  assert.ok(open(example).command);
  assert.equal(shown.ifTheyWantATour, undefined);
  const first = touring(1, 'It is unseen.');
  assert.match(
    first.tour!.join(' '),
    /stop 1 of 3, The halo.*It is unseen.*Say “open stop 2” to go on to “The gas”. Then wait/s
  );
  // A chat may reread this page after the user says next. It has to find the way on, not repeat.
  assert.match(first.tour!.at(-1)!, /already told them.*open the link “Open stop 2/);
  const on = Object.entries(first.next).filter(([name]) => name.startsWith('Open stop'));
  assert.deepEqual(
    on.map(([name, link]) => [name, link.split('/').at(-1)]),
    [
      ['Open stop 2 of the tour, The gas', 'tour?stop=next&after=1'],
      ['Open stop 3 of the tour, The stars', 'tour?stop=next&after=2'],
    ]
  );
  assert.ok(!first.next['Back one stop'] && first.next['End the tour']);
  const final = touring(3, 'Look.');
  assert.match(final.tour!.join(' '), /last stop/);
  assert.ok(final.next['Back one stop'] && !/open stop/i.test(final.tour!.join(' ')));
  assert.match(
    touring(2).tour!.join(' '),
    /paused at stop 2.*Say “open stop 3” to go on to “The stars”. When they say that, or just next, open the link “Open stop 3/
  );
  assert.doesNotMatch(touring(3).tour!.join(' '), /open stop/i);
  // A chat that may only follow links picks each stop from the ones not shown yet.
  assert.match(connected.next['Lead them to: The shadow'], /tour\?stop=shadow$/);
  // A young galaxy has no stars or nucleus. Say so, say when, and offer nothing that shows them.
  const starless = {
    ...seen,
    elapsed: 20,
    speed: 5,
    measurements: { ...seen.measurements, starCount: 0, stellarMass: 0, stellarRadius90: 0, formationRate: 0 },
    blackHoles: [{ ...seen.blackHoles[0], nuclearMass: 0 }],
    camera: { ...seen.camera, tour: null },
  };
  const young = reply(base, starless, false);
  assert.match(young.facts.join(' '), /before the first stars.*near 50 million years, about 6 seconds from now/);
  assert.match(young.facts.join(' '), /no nucleus of stars\./);
  const offers = Object.keys(young.next);
  assert.ok(offers.includes('Open stop 3 of the standard tour, Gas falling in'));
  assert.ok(offers.includes('Lead them to: The black hole'));
  for (const later of ['The stars', 'New stars', 'Seen from the side', 'Seen from above'])
    assert.ok(!offers.some((name) => name.includes(later)), later);
  const stageOf = (change: object, m: object = {}) =>
    stage({ ...starless, ...change, measurements: { ...starless.measurements, ...m } })!;
  assert.match(stageOf({ speed: 0.1 }), /about 5 minutes from now/);
  assert.match(stageOf({ speed: 0 }), /once the clock runs again/);
  assert.match(stageOf({ elapsed: 60 }), /should light up soon\.$/);
  assert.match(stageOf({}, { gasMass: 0 }), /no gas to make them from/);
  assert.match(
    stageOf({}, { stellarMass: 3e9, starCount: 900, stellarThickness: 0.15, formationRate: 2e7 }),
    /growing galaxy.*thin disk.*keep lighting up/
  );
  assert.equal(stage({ elapsed: 5, speed: 1 }), undefined);
  const led = { title: 'The shadow', number: 2, stops: ['The gas', 'The shadow'], leading: true };
  const leading = reply(base, { ...seen, camera: { ...seen.camera, tour: { ...led, caption: 'Dark.' } } }, true);
  assert.match(leading.tour!.join(' '), /leading a tour.*stop 2, The shadow.*Dark.*offering the one stop/s);
  assert.ok(leading.next['Lead them to: The ring of light']);
  assert.ok(!leading.next['Lead them to: The gas'] && !leading.next['Lead them to: The shadow']);
  // Say which stop to correct, counting as the user would.
  const wordless = 'stops=[{"title":"A","view":{"action":"setView","target":"gas"}}]';
  assert.match(readAddress('startTour', new URLSearchParams(wordless)).error!, /^Stop 1: .*caption/);

  const away = reply(base, { ...seen, camera: { ...seen.camera, tabVisible: false } }, true);
  assert.match(away.done!, /switch back/);
  const wrong = reply(base, { ...seen, error: 'speed: Invalid' }, true);
  assert.ok(wrong.howTo && !wrong.done && wrong.next['Pause']);
  // A tab from an older deployment reports less. Say only what it knows.
  assert.doesNotMatch(facts({ elapsed: 0, speed: 0, blackHoles: [] }).join(), /undefined|NaN/);
  assert.match(facts({ elapsed: 0, speed: 0 }).join(), /Paused/);
  // A camera reply leaves the speed out, which says nothing about the clock.
  assert.doesNotMatch(facts({ elapsed: 58.7 }).join(), /Paused|Running/);
});

test('replies describe the picture for chats that cannot see it', () => {
  const blackHoles = [{ id: 1, mass: 1e6, gravitationalRadius: 5e-11 }];
  const camera = {
    focusId: 1,
    spanKpc: 30,
    minSpanKpc: 1e-12,
    maxSpanKpc: 1800,
    darkMatterVisible: true,
  };
  assert.equal(legend({}), undefined);
  const young = { gasCount: 1, darkMatterCount: 1, stellarMass: 0 };
  assert.match(legend({ camera, measurements: young })!.join(' '), /no stars to see yet/);
  assert.match(legend({ camera, blackHoles })!.join(' '), /star clusters.*dark matter, which/);
  const hidden = { ...camera, darkMatterVisible: false };
  assert.match(legend({ camera: hidden, blackHoles })!.join(' '), /Dark matter is hidden/);
  const close = legend({ camera: { ...camera, spanKpc: 3e-9 }, blackHoles })!.join(' ');
  assert.match(close, /shadow/);
  assert.doesNotMatch(close, /star clusters/);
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
