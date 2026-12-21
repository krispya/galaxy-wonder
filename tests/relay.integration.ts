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
    assert.equal((await main.post({ ...pause, extra: 'x'.repeat(4096) })).status, 413);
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
      name: 'change_galaxy',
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
    const example = info.viewGuide.examples.showDarkMatterHalo;
    assert.deepEqual(example, { action: 'setView', target: 'halo' });
    assert.ok(client.getInstructions()?.includes(JSON.stringify(example)));
    const shown = await fetch(info.session.actions, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(example),
    });
    assert.deepEqual(await shown.json(), { echo: example });
    assert.equal(info.units.elapsed, 'Myr');
    assert.equal((await (await fetch(main.link)).json()).session.actions, main.link + '/actions');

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
    assert.equal((await fetch(other.link)).status, 200);
  }
);
