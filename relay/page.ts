// Chats browse the web. Some, like ChatGPT, only follow links they find on a page, so give them a
// real one. Programs that do not ask for HTML get the same reply as JSON.

type Reply = {
  error?: string;
  tellTheUser?: string;
  note?: string;
  done?: string;
  tour?: string[];
  facts?: string[];
  onScreen?: string[];
  ifTheyWantATour?: string[];
  howTo?: string;
  next?: Record<string, string>;
  session?: Record<string, string>;
};

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Labels are written by whoever holds the link, so nothing reaches the page unescaped. */
function escape(text: string) {
  return text.replace(/[&<>"']/g, (character) => entities[character]);
}

function list(title: string, items: string[] = []) {
  if (!items.length) return '';
  return '<h2>' + title + '</h2><ul>' + items.map((item) => '<li>' + item + '</li>').join('') + '</ul>';
}

function anchors(links: Record<string, string> = {}) {
  return Object.entries(links).map(
    ([name, url]) => '<a href="' + escape(url) + '">' + escape(name) + '</a>'
  );
}

export function wantsPage(request: Request) {
  return request.headers.get('Accept')?.includes('text/html') ?? false;
}

export function page(reply: Reply, raw?: object) {
  const { error, tellTheUser, note, done, tour, facts, onScreen, ifTheyWantATour, howTo, next, session } = reply;
  const { skill, science, state } = session ?? {};
  const more = { ...(skill && { 'Guide for assistants': skill }), ...(science && { 'The science behind the model': science }), ...(state && { 'Every raw measurement as JSON': state }) };
  const body = [
    '<h1>Galaxy Wonder, live</h1>',
    ...[error, tellTheUser, note, done].map((text) =>
      text ? '<p><strong>' + escape(text) + '</strong></p>' : ''
    ),
    list('Your tour', tour?.map(escape)),
    list('Facts right now', facts?.map(escape)),
    list('What the user sees', onScreen?.map(escape)),
    list('If the user wants a tour', ifTheyWantATour?.map(escape)),
    list('Open a link to do it on the user’s screen', anchors(next)),
    next
      ? '<p>Opening a link is the whole action, and a tool that only reads pages can do it. The user’s screen changes as soon as the page loads.</p>'
      : '',
    howTo ? '<h2>How to use this page</h2><p>' + escape(howTo) + '</p>' : '',
    list('More', anchors(more)),
    raw ? '<h2>Raw numbers</h2><pre>' + escape(JSON.stringify(raw, null, 1)) + '</pre>' : '',
  ];
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width"><title>Galaxy Wonder, live</title>' +
    '<style>body{max-width:44rem;margin:2rem auto;padding:0 1rem;background:#05070c;color:#dde5f2;font:15px/1.5 ui-monospace,Menlo,monospace}a{color:#ffd37a}h2{font-size:1rem;margin-top:2rem}pre{white-space:pre-wrap}</style>' +
    '</head><body>' +
    body.join('') +
    '</body></html>';
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      Vary: 'Accept',
    },
  });
}
