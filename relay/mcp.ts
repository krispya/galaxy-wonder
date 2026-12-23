import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { z } from 'zod';
import { facts, legend } from '../src/agent/describe';
import { haloCommand, viewGuide } from '../src/agent/guide';
import { action, capabilities, metrics, query, show, type Command } from '../src/agent/protocol';
import { science } from '../src/agent/science';
import references from '../public/agent/references.json';
import skill from '../public/skills/galaxy-wonder/SKILL.md';

type Invoke = (session: string, command: Command) => Promise<{ status: number; body: object }>;

function result(value: object, isError = false) {
  return { isError, content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

/** Lead with sentences an assistant can repeat, ahead of the numbers behind them. */
function told({ status, body }: { status: number; body: object }) {
  if (status !== 200) return result(body, true);
  return result({ facts: facts(body), onScreen: legend(body), ...body });
}

export async function mcp(request: Request, invoke: Invoke) {
  const showHalo =
    'For “show me dark matter”, call show_galaxy once with command ' + haloCommand + '.';
  const server = new McpServer(
    { name: 'galaxy-wonder', version: '1.0.0' },
    {
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
      instructions:
        'Explain by showing, with one show_galaxy command per answer. setView with highlight frames and rings a target at once, and highlight anatomy labels a black hole. Then answer from facts and onScreen in the reply, without reading the state again. Facts give the galaxy’s stage. A young one has no stars or nucleus of stars yet, so read them with observe_galaxy before you plan a tour, and never promise what has not formed. For a tour, send one startTour with stops you build from the conversation: what the user asked about, in words that suit them. Without stops it is the standard tour, for a user with nothing in mind. Then send {"action":"tour","stop":"next"} once per message, add a few sentences to its caption and wait for the user. Only change speed, particles or black holes when asked. ' +
        showHalo + ' ' + viewGuide.motion,
    }
  );
  server.registerResource(
    'galaxy-wonder',
    new URL('/SKILL.md', request.url).href,
    {
      description: 'Live view commands, camera feedback and science guide.',
      mimeType: 'text/markdown',
    },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: skill }] })
  );
  const session = z
    .string()
    .max(512)
    .describe('Galaxy link from the Agent tab or its 16-character ID.');
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  server.registerTool(
    'observe_galaxy',
    {
      description:
        'Read a shared tab. State includes radii enclosing 90% of stellar, gas and dark matter mass, supernova counts, stellar gas and metal return, and the recent gas metallicity trend. camera.flashes identifies active burst types in the view. camera.darkMatterVisible and camera.spanKpc update immediately. camera.rendered follows during animation. Time in Myr, distances in kpc, masses in solar masses and mass rates per Myr.',
      inputSchema: { session, query },
      annotations: read,
    },
    async (args) => {
      return told(await invoke(args.session, args.query));
    }
  );
  server.registerTool(
    'poll_galaxy',
    {
      description:
        'Read selected measurements in one request. Omit after for the latest sample, use 0 for retained history, or pass the previous cursor for new samples only. Results include units and simulated times in Myr. A truncated result has a gap before its first row.',
      inputSchema: { session, fields: metrics.shape.fields, after: metrics.shape.after },
      annotations: read,
    },
    async ({ session, fields, after }) => {
      const { body, status } = await invoke(session, { query: 'metrics', fields, after });
      return result(body, status !== 200);
    }
  );
  // Clients ask before a destructive tool, or leave it out. Moving the camera should not need that.
  server.registerTool(
    'show_galaxy',
    {
      description:
        'Show something on the user’s screen: move the camera, label or ring things, or give a guided tour. The galaxy itself stays as it is. ' +
        showHalo +
        ' Use setView for the galaxy, gas or a physical span. Follow camera.transitionNote while moving.',
      inputSchema: { session, command: show },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      return told(await invoke(args.session, args.command));
    }
  );
  server.registerTool(
    'change_galaxy',
    {
      description:
        'Change the simulation itself: its speed, particles or black holes. Use show_galaxy to show things. Spawning and particle edits can permanently change this run. Never retry blindly.',
      inputSchema: { session, command: action },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      return told(await invoke(args.session, args.command));
    }
  );
  server.registerTool(
    'galaxy_science',
    {
      description:
        'Look up model assumptions, equations, limitations, papers, implementation locations and units. Omit topic for a list.',
      inputSchema: { topic: z.string().optional() },
      annotations: read,
    },
    async ({ topic }) => {
      if (!topic)
        return result({
          topics: [...science.map((entry) => entry.topic), 'references', 'capabilities'],
        });
      if (topic === 'references') return result(references);
      if (topic === 'capabilities') return result(capabilities);
      const entry = science.find((item) => item.topic === topic);
      return entry ? result(entry) : result({ error: 'Unknown topic.' }, true);
    }
  );

  // Stateless MCP over HTTP. The browser owns the session, independently of the MCP client.
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 16384,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
