import { action, capabilities, metrics, query, type Command } from '../src/agent/protocol';
import { science } from '../src/agent/science';
import references from '../public/agent/references.json';
import skill from '../public/skills/galaxy-wonder/SKILL.md';
import { mcp } from './mcp';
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

// Some HTTP clients stream JSON without a Content-Length. Bound the actual
// body before parsing, including for chunked requests.
async function readAction(request: Request) {
  if (!request.body) return error(400, 'Missing action.');
  const bytes = new Uint8Array(4096);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.length > bytes.length) return error(413, 'Action exceeds 4096 bytes.');
    bytes.set(chunk, length);
    length += chunk.length;
  }
  try {
    return action.parse(JSON.parse(new TextDecoder().decode(bytes.subarray(0, length))));
  } catch {
    return error(400, 'Invalid action. See /capabilities.');
  }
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

    async function invoke(session: string, command: Command) {
      const prefix = url.origin + '/s/';
      const address = session.startsWith(prefix)
        ? session.slice(prefix.length).replace(/\/$/, '')
        : session;
      if (!/^[a-f0-9]{16}$/.test(address))
        return failure(400, 'Use the galaxy link from the Agent tab.');
      return env.SESSIONS.getByName(address).invoke(command);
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
      const params = url.searchParams;
      const after = params.get('after');
      if (params.getAll('after').length > 1 || (after !== null && !/^\d+$/.test(after)))
        return error(400, 'Use one nonnegative integer for after.');
      const parsed = metrics.safeParse({
        query: 'metrics',
        fields: params.get('fields')?.split(','),
        after: after === null ? undefined : Number(after),
      });
      if (!parsed.success || params.getAll('fields').length !== 1)
        return error(
          400,
          'Use comma-separated metric fields and an optional integer after. See /capabilities.'
        );
      command = parsed.data;
    } else {
      if (request.method !== 'GET') return error(405, 'Use GET.');
      const parsed = query.safeParse(route || 'state');
      if (!parsed.success) return error(404, 'Unknown route. See /capabilities.');
      command = parsed.data;
    }
    const { status, body } = await invoke(session, command);
    if (!route && status === 200) {
      const base = url.origin + '/s/' + session;
      return json({
        ...body,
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
        viewGuide: capabilities.viewGuide,
        units: capabilities.units,
      });
    }
    return json(body, status);
  },
} satisfies ExportedHandler<Env>;
