import { ended, explain, howTo, readAddress, reply } from '../src/agent/links';
import { action, capabilities, query, type Command } from '../src/agent/protocol';
import { science } from '../src/agent/science';
import references from '../public/agent/references.json';
import skill from '../public/skills/galaxy-wonder/SKILL.md';
import { mcp } from './mcp';
import { page, wantsPage } from './page';
import { failure, GalaxySession } from './session';

export { GalaxySession };

interface Env {
  APP_ORIGIN: string;
  SESSIONS: DurableObjectNamespace<GalaxySession>;
  CREATIONS: RateLimit;
  REQUESTS: RateLimit;
}

function json(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
  });
}

function error(status: number, message: string) {
  return json({ error: message }, status);
}

/** Room for a tour of twelve stops, with every caption at its full length. */
const maxActionBytes = 16384;

// Some HTTP clients stream JSON without a Content-Length. Bound the actual
// body before parsing, including for chunked requests.
async function readAction(request: Request) {
  if (!request.body) return error(400, 'Missing action.');
  const bytes = new Uint8Array(maxActionBytes);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.length > bytes.length) return error(413, 'Action exceeds ' + maxActionBytes + ' bytes.');
    bytes.set(chunk, length);
    length += chunk.length;
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  } catch {
    return error(400, 'Invalid JSON.');
  }
  const { data, error: wrong } = action.safeParse(value);
  return data ?? error(400, 'Invalid action. ' + explain(wrong!) + ' See /capabilities.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = request.headers.get('Origin');
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (!local && url.protocol !== 'https:') return error(403, 'HTTPS required.');
    const allowed =
      (origin && env.APP_ORIGIN.split(',').includes(origin)) ||
      (local && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? ''));
    if (path === '/mcp' && origin && !allowed) return error(403, 'Origin denied.');
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    if (path === '/connect') {
      if (!allowed) return error(403, 'A simulator origin is required.');
      if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return error(426, 'WebSocket required.');
      if (!(await env.CREATIONS.limit({ key: ip })).success)
        return error(429, 'Too many sessions.');
      const session = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
      return env.SESSIONS.getByName(session).fetch(request);
    }
    if (!(await env.REQUESTS.limit({ key: ip })).success) return error(429, 'Too many requests.');
    if (request.method === 'OPTIONS' && path !== '/mcp') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    async function invoke(session: string, command: Command, step?: string) {
      const prefix = url.origin + '/s/';
      const address = session.startsWith(prefix)
        ? session.slice(prefix.length).replace(/\/$/, '')
        : session;
      if (!/^[a-f0-9]{16}$/.test(address))
        return failure(400, 'Use the galaxy link from the Agent tab.');
      return env.SESSIONS.getByName(address).invoke(command, step);
    }

    if (path === '/mcp') {
      if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      return mcp(request, invoke);
    }
    if (request.method === 'GET') {
      if (path === '/SKILL.md')
        return new Response(skill, {
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          },
        });
      if (path === '/capabilities') return json(capabilities);
      if (path === '/references') return json(references);
      if (path === '/science') return json(science);
      const topic = science.find((item) => path === '/science/' + item.topic);
      if (topic) return json(topic);
    }

    /** Answer a chat with a page of links, and a program with the same thing as JSON. */
    function tell(told: object, raw?: object) {
      return wantsPage(request) ? page(told, raw) : json({ ...told, ...raw });
    }

    const opened = /^\/s\/([a-f0-9]{16})\/do\/([a-z0-9]{1,16})\/([A-Za-z-]+)$/.exec(path);
    if (opened) {
      const [, session, step, name] = opened;
      if (request.method !== 'GET') return error(405, 'Use GET.');
      const base = url.origin + '/s/' + session;
      const read = readAddress(name, url.searchParams);
      let { status, body } = read.command
        ? await invoke(session, read.command, step)
        : failure(400, read.error);
      // Give a chat that made a mistake the current galaxy and its addresses to carry on from.
      if (status === 400 || status === 422) {
        const state = await invoke(session, 'state');
        if (state.status === 200) body = { ...state.body, ...body };
      }
      // Chats often hide the body of a failed page. Say what went wrong in one they can read.
      if (status === 410 && 'error' in body) return tell(ended(String(body.error)));
      // Raw numbers are long to read and slow to convert. Send them only when asked for.
      const reading = !read.command || typeof read.command === 'string' || 'query' in read.command;
      const raw = status === 200 && reading;
      const told = reply(base, body, !reading);
      if (status === 429) return json(told, status);
      return tell(told, raw ? { units: capabilities.units, ...body } : undefined);
    }

    const match = /^\/s\/([a-f0-9]{16})(?:\/([^/]*))?$/.exec(path);
    if (!match) return error(404, 'Use a galaxy link or see /capabilities.');
    const [, session, route] = match;
    let command: Command;
    if (route === 'actions') {
      if (request.method !== 'POST') return error(405, 'Use POST.');
      if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json')
        return error(415, 'Use application/json.');
      const parsed = await readAction(request);
      if (parsed instanceof Response) return parsed;
      command = parsed;
    } else if (route === 'metrics') {
      if (request.method !== 'GET') return error(405, 'Use GET.');
      const read = readAddress('metrics', url.searchParams);
      if (!read.command)
        return error(
          400,
          'Use comma-separated metric fields and an optional integer after. See /capabilities.'
        );
      command = read.command;
    } else {
      if (request.method !== 'GET') return error(405, 'Use GET.');
      const parsed = query.safeParse(route || 'state');
      if (!parsed.success) return error(404, 'Unknown route. See /capabilities.');
      command = parsed.data;
    }
    const { status, body } = await invoke(session, command);
    if (!route && status === 410 && 'error' in body) return tell(ended(String(body.error)));
    if (!route && status === 200) {
      const base = url.origin + '/s/' + session;
      return tell({
        howTo,
        ...reply(base, body, false),
        session: {
          access: 'read and modify',
          state: base + '/state',
          metrics: base + '/metrics',
          camera: base + '/camera',
          actions: base + '/actions',
          skill: url.origin + '/SKILL.md',
          capabilities: url.origin + '/capabilities',
          science: url.origin + '/science',
          references: url.origin + '/references',
          mcp: url.origin + '/mcp',
        },
      });
    }
    return json(body, status);
  },
} satisfies ExportedHandler<Env>;
