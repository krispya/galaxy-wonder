import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { unstable_dev } from 'wrangler';
import WebSocket from 'ws';

test(
  'All shared galaxies accept edits, serialize HTTP and MCP requests and expire on disconnect',
  { timeout: 30000 },
  async (t) => {
    const worker = await unstable_dev('relay/index.ts', {
      ip: '127.0.0.1',
      port: 0,
      inspectorPort: 0,
      vars: { APP_ORIGIN: 'https://krispya.github.io,https://preview.example' },
      local: true,
      persist: false,
      logLevel: 'error',
      experimental: { disableExperimentalWarning: true, watch: false, disableDevRegistry: true },
    });
    const base = 'http://127.0.0.1:' + worker.port;
    const sockets: WebSocket[] = [];
    const client = new Client({ name: 'galaxy-test', version: '1.0.0' });
    t.after(async () => {
      await client.close();
      for (const socket of sockets) socket.terminate();
      await worker.stop();
    });

    async function pair(camera: 'current' | 'legacy' | 'hold' = 'current') {
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/connect', {
        origin: 'http://localhost:5173',
      });
      sockets.push(socket);
      const [hello] = await once(socket, 'message');
      const { session, expires, now } = JSON.parse(hello);
      assert.ok(expires - now <= 3600000 && expires - now > 3590000);
      const commands: unknown[] = [];
      socket.on('message', (message) => {
        const { id, command } = JSON.parse(message.toString());
        commands.push(command);
        if (command === 'camera') {
          if (camera === 'hold') return;
          const view = camera === 'current' ? { transitioning: false } : { zoomLevel: 0.1 };
          socket.send(JSON.stringify({ id, data: { camera: view } }));
          return;
        }
        socket.send(JSON.stringify({ id: 'stale', data: { wrong: true } }));
        socket.send(JSON.stringify({ id, data: { echo: command } }));
      });
      assert.match(session, /^[a-f0-9]{16}$/);
      const link = base + '/s/' + session;
      const headers = { 'Content-Type': 'application/json' };
      function post(action: object) {
        return fetch(link + '/actions', { method: 'POST', headers, body: JSON.stringify(action) });
      }
      return { link, session, socket, commands, post };
    }

    const pause = { action: 'setSpeed', speed: 0 };
    const main = await pair('hold');
    const other = await pair();
    assert.notEqual(other.link, main.link);
    const preflight = await fetch(main.link + '/actions', {
      method: 'OPTIONS',
      headers: { Origin: 'https://example.org', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal((await fetch(base + '/state')).status, 404);
    assert.equal((await fetch(base + '/s/bad-identifier')).status, 404);
    for (const origin of ['https://krispya.github.io', 'https://preview.example']) {
      // An allowed simulator reaches the WebSocket upgrade check.
      assert.equal((await fetch(base + '/connect', { headers: { origin } })).status, 426);
    }
    assert.equal((await fetch(base + '/connect')).status, 403);
    assert.equal(
      (await fetch(base + '/connect', { headers: { origin: 'https://example.org' } })).status,
      403
    );
    assert.equal((await main.post({ ...pause, speed: -1 })).status, 400);
    assert.equal((await main.post({ action: 'eval' })).status, 400);
    assert.equal((await main.post({ action: 'setParticles' })).status, 400);
    assert.equal(
      (await main.post({ action: 'spawnBlackHole', mass: 1e6, offset: [0, 0, 0] })).status,
      400
    );
    assert.equal((await main.post({ ...pause, extra: true })).status, 400);
    assert.equal((await main.post({ ...pause, extra: 'x'.repeat(16384) })).status, 413);
    assert.deepEqual(other.commands, []);
    assert.deepEqual(main.commands, []);
    assert.deepEqual(await (await main.post(pause)).json(), { echo: pause });
    assert.deepEqual(await (await fetch(other.link + '/state')).json(), {
      echo: 'state',
    });
    assert.deepEqual(other.commands, ['state']);
    assert.deepEqual(main.commands, [pause]);

    await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp')));
    const { tools } = await client.listTools();
    assert.equal(
      tools.find((tool) => tool.name === 'change_galaxy')?.annotations?.readOnlyHint,
      false
    );
    // Some clients leave destructive tools out, and showing something must still work there.
    const show = tools.find((tool) => tool.name === 'show_galaxy')!.annotations!;
    assert.deepEqual([show.destructiveHint, show.readOnlyHint], [false, false]);
    const edited = await client.callTool({
      name: 'show_galaxy',
      arguments: { session: other.link, command: { action: 'setParticles', gas: 0 } },
    });
    assert.equal(edited.isError, true);
    const observe = await client.callTool({
      name: 'observe_galaxy',
      arguments: { session: other.link, query: 'black-holes' },
    });
    assert.equal(observe.isError, false);
    assert.deepEqual(other.commands, ['state', 'black-holes']);
    const change = (session: string) =>
      client.callTool({ name: 'change_galaxy', arguments: { session, command: pause } });
    assert.equal((await change(other.session)).isError, false);
    assert.deepEqual(other.commands, ['state', 'black-holes', pause]);
    assert.equal((await change(main.link)).isError, false);
    assert.deepEqual(main.commands, [pause, pause]);
    const model = await client.callTool({
      name: 'galaxy_science',
      arguments: { topic: 'black-hole-accretion' },
    });
    assert.match(JSON.stringify(model.content), /stv2056/);
    const halo = { action: 'setView', target: 'halo', darkMatterVisible: true };
    assert.deepEqual(await (await other.post(halo)).json(), { echo: halo });
    assert.equal((await other.post({ action: 'setView', spanKpc: -1 })).status, 400);
    const frame = { action: 'setView', spanKpc: 25, darkMatterVisible: false };
    const result = await client.callTool({
      name: 'show_galaxy',
      arguments: { session: other.link, command: frame },
    });
    assert.equal(result.isError, false);
    assert.deepEqual(other.commands.slice(-3), ['camera', halo, frame]);

    const legacy = await pair('legacy');
    const zoom = { action: 'zoomTo', level: 0.1 };
    assert.equal((await legacy.post(zoom)).status, 409);
    assert.equal((await legacy.post(halo)).status, 409);
    const oldFocus = await client.callTool({
      name: 'change_galaxy',
      arguments: { session: legacy.link, command: { action: 'focus', id: 1 } },
    });
    assert.equal(oldFocus.isError, true);
    assert.match(JSON.stringify(oldFocus.content), /older camera/);
    assert.deepEqual(legacy.commands, ['camera']);
    assert.equal((await fetch(legacy.link)).status, 200);
    assert.equal((await fetch(base + '/science/no-such-model')).status, 404);
    assert.match(
      await (await fetch(base + '/references')).text(),
      /src\/black-holes\/accretion.ts/
    );

    const info = await (await fetch(other.link)).json();
    assert.equal(info.session.access, 'read and modify');
    assert.equal(info.session.actions, other.link + '/actions');
    assert.equal(info.session.state, other.link + '/state');
    assert.equal(info.session.camera, other.link + '/camera');
    assert.equal(info.session.metrics, other.link + '/metrics');
    assert.equal(
      tools.find((tool) => tool.name === 'poll_galaxy')?.annotations?.readOnlyHint,
      true
    );
    const fields = ['supernovaePerMyr', 'hotGasMass'];
    const metrics = info.session.metrics + '?fields=' + fields.join(',');
    assert.deepEqual(await (await fetch(metrics)).json(), { echo: { query: 'metrics', fields } });
    const requestMetrics = { query: 'metrics', fields, after: 8 };
    assert.deepEqual(await (await fetch(metrics + '&after=8')).json(), { echo: requestMetrics });
    const poll = await client.callTool({
      name: 'poll_galaxy',
      arguments: { session: other.link, fields, after: 8 },
    });
    assert.equal(poll.isError, false);
    assert.deepEqual(other.commands.at(-1), requestMetrics);
    const sent = other.commands.length;
    for (const search of ['', '?fields=due', '?fields=gasMass&after=', '?fields=gasMass&after=1.5'])
      assert.equal((await fetch(info.session.metrics + search)).status, 400);
    assert.equal((await other.post(requestMetrics)).status, 400);
    assert.equal(other.commands.length, sent);
    assert.equal(info.session.skill, base + '/SKILL.md');
    const guide = await fetch(info.session.skill);
    assert.equal(guide.status, 200);
    assert.match(guide.headers.get('Content-Type')!, /text\/markdown/);
    const skill = readFileSync('public/skills/galaxy-wonder/SKILL.md', 'utf8');
    assert.equal(await guide.text(), skill);
    const resources = await client.listResources();
    assert.ok(resources.resources.some((r) => r.uri === info.session.skill));
    const { contents } = await client.readResource({ uri: info.session.skill });
    assert.ok('text' in contents[0]);
    assert.equal(contents[0].text, skill);
    const example = { action: 'setView', target: 'halo' };
    assert.ok(client.getInstructions()?.includes(JSON.stringify(example)));
    const shown = await fetch(info.session.actions, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(example),
    });
    assert.deepEqual(await shown.json(), { echo: example });
    assert.equal((await (await fetch(main.link)).json()).session.actions, main.link + '/actions');

    // An agent's own tour at full length fits in an address, a POST and the record of what ran.
    const stops = Array.from({ length: 12 }, (_, i) => ({
      title: 'Stop ' + (i + 1) + ' ' + 't'.repeat(50),
      view: { action: 'highlight', target: 'shadow', id: 1, caption: 'c'.repeat(280) },
    }));
    const tour = { action: 'startTour', stops };
    const lead = other.link + '/do/tour1/startTour?stops=' + encodeURIComponent(JSON.stringify(stops));
    const sofar = other.commands.length;
    assert.ok((await (await fetch(lead)).json()).done);
    assert.match((await (await fetch(lead)).json()).note, /Already done/);
    assert.deepEqual(await (await other.post(tour)).json(), { echo: tour });
    assert.deepEqual(other.commands.slice(sofar), [tour, 'state', tour]);
    const wordless = [{ title: 'A', view: { action: 'highlight', target: 'shadow' } }];
    const refused = await other.post({ action: 'startTour', stops: wordless });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /Stop 1: Every stop needs a caption/);

    // A chat that can only open addresses follows one, then a retry or link preview repeats it.
    const spawn = { action: 'spawnBlackHole', mass: 1e6, offset: [3, 0, 0] };
    const opened = other.link + '/do/abc1/spawnBlackHole?mass=1000000&offset=3,0,0';
    const before = other.commands.length;
    const [once1, once2] = await Promise.all([fetch(opened), fetch(opened)]);
    assert.equal(once1.headers.get('Cache-Control'), 'no-store');
    const replies = [await once1.json(), await once2.json()];
    assert.deepEqual(other.commands.slice(before), [spawn, 'state']);
    assert.deepEqual(replies.map((reply) => 'note' in reply).sort(), [false, true]);
    assert.ok(replies[0].next['Read every raw measurement'].startsWith(other.link + '/do/'));
    assert.equal(replies.filter((reply) => reply.done).length, 1);
    await fetch(opened.replace('abc1', 'abc2'));
    assert.deepEqual(other.commands.at(-1), spawn);
    const read = other.link + '/do/abc1/state';
    const reads = other.commands.length;
    const raw = await (await fetch(read)).json();
    await fetch(read);
    assert.equal(raw.echo, 'state');
    assert.equal(raw.units.elapsed, 'Myr');
    assert.deepEqual(other.commands.slice(reads), ['state', 'state']);
    // ChatGPT asks for HTML and follows only the links it finds on a page.
    const browser = { headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } };
    const visited = await fetch(other.link, browser);
    assert.match(visited.headers.get('Content-Type')!, /text\/html/);
    assert.match(visited.headers.get('Content-Security-Policy')!, /default-src 'none'/);
    const html = await visited.text();
    const [, history] = html.match(/<a href="([^"]*metrics[^"]*)">Read the history/)!;
    const followed = await fetch(history.replaceAll('&amp;', '&'), browser);
    assert.match(await followed.text(), /<pre>.*echo/s);
    const typo = await fetch(other.link + '/do/abc5/%3Cb%3E', browser);
    assert.doesNotMatch(await typo.text(), /<b>/);
    const asked = other.commands.length;
    assert.equal((await fetch(opened, { method: 'HEAD' })).status, 405);
    assert.equal((await fetch(opened, { method: 'POST' })).status, 405);
    const wrong = await fetch(other.link + '/do/abc3/setSpeed?speed=999');
    assert.equal(wrong.status, 200);
    const mistake = await wrong.json();
    assert.match(mistake.error, /speed/);
    assert.ok(mistake.howTo && mistake.next['Read every raw measurement']);
    assert.deepEqual(other.commands.slice(asked), ['state']);
    assert.ok(info.howTo && info.next['Read every raw measurement']);

    // Hold the first reply while clients using different transports join the queue.
    const first = once(main.socket, 'message');
    const camera = fetch(main.link + '/camera');
    const [request] = await first;
    const resume = { action: 'setSpeed', speed: 1 };
    const second = main.post(resume);
    await delay(40);
    const third = change(main.link);
    await delay(40);
    assert.equal(main.commands.at(-1), 'camera');
    main.socket.send(JSON.stringify({ id: JSON.parse(request).id, data: { ok: true } }));
    assert.equal((await camera).status, 200);
    assert.equal((await second).status, 200);
    assert.equal((await third).isError, false);
    assert.deepEqual(main.commands.slice(-3), ['camera', resume, pause]);

    const pending = once(main.socket, 'message');
    const inFlight = fetch(main.link + '/camera');
    await pending;
    const queued = main.post(pause);
    await delay(40);
    main.socket.close();
    assert.equal((await inFlight).status, 410);
    assert.equal((await queued).status, 410);
    assert.equal((await main.post(pause)).status, 410);
    // A chat can read why an old link fails, while programs still get the status.
    for (const link of [main.link, main.link + '/do/abc9/state']) {
      const gone = await fetch(link);
      assert.equal(gone.status, 200);
      const { error, tellTheUser, next } = await gone.json();
      assert.match(error, /Reconnect/);
      assert.match(tellTheUser, /Copy prompt/);
      assert.equal(next, undefined);
    }
    assert.equal((await fetch(main.link + '/state')).status, 410);
    assert.equal((await fetch(other.link)).status, 200);
  }
);
