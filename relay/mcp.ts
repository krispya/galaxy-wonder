import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { z } from 'zod';
import { haloCommand, viewGuide } from '../src/agent/guide';
import { action, capabilities, metrics, query, type Command } from '../src/agent/protocol';
import { science } from '../src/agent/science';
import references from '../public/agent/references.json';
import skill from '../public/skills/galaxy-wonder/SKILL.md';

type Invoke = (session: string, command: Command) => Promise<{ status: number; body: object }>;

function result(value: object, isError = false) {
  return { isError, content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

export async function mcp(request: Request, invoke: Invoke) {
  const showHalo =
    'For “show me dark matter”, call change_galaxy once with command ' + haloCommand + '.';
  const server = new McpServer(
    { name: 'galaxy-wonder', version: '1.0.0' },
    {
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
      instructions: 'Only make requested changes. ' + showHalo + ' ' + viewGuide.motion,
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
      const { body, status } = await invoke(args.session, args.query);
      return result(body, status !== 200);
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
  server.registerTool(
    'change_galaxy',
    {
      description:
        showHalo +
        ' Use setView for the galaxy, gas or a physical span. Follow camera.transitionNote while moving. Spawning and particle edits can permanently change this run. Never retry blindly.',
      inputSchema: { session, command: action },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      const { body, status } = await invoke(args.session, args.command);
      return result(body, status !== 200);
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
