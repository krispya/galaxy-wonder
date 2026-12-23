import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { capabilities } from '../src/agent/protocol';
import { relayOrigin } from '../src/agent/relay';
import { science } from '../src/agent/science';

// Keep each use of a paper alongside its local explanation. Different parts
// of the model can draw on different results from the same paper.
const citations = new Map<string, { location: string; implementationNote: string }[]>();
for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' }).sort()) {
  const path = file.replaceAll('\\', '/');
  if (!path.endsWith('.ts') || path.startsWith('agent/')) continue;
  const lines = readFileSync('src/' + file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const [url] of line.matchAll(
      /https:\/\/(?:arxiv\.org|doi\.org|ui\.adsabs\.harvard\.edu)\/\S+/g
    )) {
      const sources = citations.get(url) ?? [];
      const note: string[] = [];
      for (let j = i; j >= 0; j--) {
        const comment = lines[j].match(/^\s*(?:\/\/|\*)\s+(.+)/)?.[1];
        if (!comment || (j !== i && comment.includes('https://'))) break;
        const text = comment.split('https://')[0].trim();
        if (text) note.unshift(text);
      }
      sources.push({ location: 'src/' + path + ':' + (i + 1), implementationNote: note.join(' ') });
      citations.set(url, sources);
    }
  });
}
for (const entry of science) {
  for (const url of entry.references)
    if (!citations.has(url)) throw new Error('Unlinked reference in ' + entry.topic + ' ' + url);
}
const references = Array.from(citations, ([url, sources]) => ({ url, sources }));
const metricParameters = [
  {
    name: 'fields',
    in: 'query',
    required: true,
    style: 'form',
    explode: false,
    description: 'Comma-separated metric names.',
    schema: {
      type: 'array',
      minItems: 1,
      maxItems: capabilities.metrics.maxFields,
      uniqueItems: true,
      items: { type: 'string', enum: Object.keys(capabilities.metrics.fields) },
    },
  },
  {
    name: 'after',
    in: 'query',
    description: capabilities.metrics.polling,
    schema: { type: 'integer', minimum: 0 },
  },
];
const linkParameters = [
  {
    name: 'step',
    in: 'path',
    required: true,
    description: 'Any new word per request. Repeating an action under the same step runs it once.',
    schema: { type: 'string' },
  },
  {
    name: 'action',
    in: 'path',
    required: true,
    description: 'An action or read by name. Its other values go in the query string.',
    schema: { type: 'string' },
  },
];
const paths = Object.fromEntries(
  [
    'session',
    ...capabilities.queries,
    'actions',
    'do/{step}/{action}',
    'SKILL.md',
    'science',
    'science/{topic}',
    'references',
    'capabilities',
  ].map((name) => {
    const write = name === 'actions';
    const link = name === 'do/{step}/{action}';
    const live = write || link || name === 'session' || capabilities.queries.some((q) => q === name);
    return [
      name === 'session' ? '/s/{session}' : (live ? '/s/{session}/' : '/') + name,
      {
        [write ? 'post' : 'get']: {
          operationId: name === 'SKILL.md' ? 'skill' : name.replace(/[^a-z]/g, '_'),
          ...(live && {
            parameters: [
              {
                name: 'session',
                in: 'path',
                required: true,
                description: 'ID at the end of the shared galaxy link',
                schema: { type: 'string', pattern: '^[a-f0-9]{16}$' },
              },
              ...(name === 'metrics' ? metricParameters : []),
              ...(link ? linkParameters : []),
            ],
          }),
          ...(name === 'science/{topic}' && {
            parameters: [
              {
                name: 'topic',
                in: 'path',
                required: true,
                schema: { type: 'string', enum: science.map((s) => s.topic) },
              },
            ],
          }),
          ...(write && {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: capabilities.actions } },
            },
          }),
          responses: {
            200: { description: name === 'SKILL.md' ? 'Markdown guide for agents' : 'JSON result' },
            default: { description: 'Request failed' },
          },
        },
      },
    ];
  })
);
const relay = relayOrigin(process.env.VITE_AGENT_RELAY);
const openapi = {
  openapi: '3.1.0',
  info: { title: 'Galaxy Wonder', version: '1.0.0' },
  servers: relay ? [{ url: relay }] : [],
  paths,
};
mkdirSync('public/agent', { recursive: true });
for (const [name, value] of Object.entries({ science, references, capabilities, openapi })) {
  const file = 'public/agent/' + name + '.json';
  const content = JSON.stringify(value, null, 2) + '\n';
  if (!existsSync(file) || readFileSync(file, 'utf8') !== content) writeFileSync(file, content);
}
