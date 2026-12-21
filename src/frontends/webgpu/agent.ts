// A galaxy can stay open across deployments. Load the protocol with the app while its
// version is still available, but only start sharing when the user asks.
import {
  capabilities,
  command,
  type Command,
  type MetricsQuery,
  type Result,
} from '../../agent/protocol';
import { relayOrigin } from '../../agent/relay';
import { chatNames, mountQuestions, type LiveSession } from './questions';
import type { SendInput } from './view';

declare global {
  interface Window {
    galaxy?: {
      query: (
        ...args: [Extract<Command, string>] | ['metrics', Omit<MetricsQuery, 'query'>]
      ) => Promise<object>;
      execute: (action: Extract<Command, { action: string }>) => Promise<object>;
      capabilities: object;
    };
  }
}

const relay = relayOrigin(import.meta.env.VITE_AGENT_RELAY);

function dispatch(send: SendInput, command: Command, deadline: number): Promise<Result> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    function finish(reply: Result) {
      clearTimeout(timer);
      port1.close();
      resolve(reply);
    }
    const timer = setTimeout(
      () => finish({ error: 'Timed out. Check state before retrying.' }),
      deadline - Date.now()
    );
    port1.onmessage = (event) => finish(event.data);
    send({ type: 'agent', command, deadline, port: port2 });
  });
}

export function mountAgent(panel: HTMLElement, send: SendInput) {
  const section = panel.querySelector<HTMLElement>('#agent')!;
  section.innerHTML = `
    <p class="agent-loading" role="status">Reading your galaxy…</p>
    <div class="agent-ask" hidden>
      <div class="agent-links">
        <button data-chat="chatgpt">${chatNames.chatgpt} ↗</button>
        <button data-chat="claude">${chatNames.claude} ↗</button>
        <button data-chat="gemini" aria-label="Copy prompt and open Google Gemini">${chatNames.gemini} ↗<small>Paste to ask</small></button>
        <button class="agent-question" aria-live="polite">Copy prompt</button>
      </div>
      <button class="agent-phone" aria-haspopup="dialog">
        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M2 2h5v5H2zM13 2h5v5h-5zM2 13h5v5H2zM12 11v3h3v4h4M10 17v2M17 11h2"/>
        </svg>
        Ask on your phone
      </button>
      <dialog aria-labelledby="phone-title">
        <h2 id="phone-title">Ask on your phone</h2>
        <div class="agent-line">
          <label for="phone-provider">Open in</label>
          <label class="motion"><select id="phone-provider">
            <option value="chatgpt">ChatGPT</option>
            <option value="claude">Claude</option>
          </select></label>
        </div>
        <img hidden alt="Scan to ask about your galaxy">
        <p role="status"></p>
        <form method="dialog"><button>Done</button></form>
      </dialog>
    </div>
    <div class="agent-sharing" hidden>
      <span role="status"></span>
      <button class="agent-disconnect">Stop sharing</button>
    </div>
    <div class="agent-feedback" role="status"></div>
    <a class="agent-open" target="_blank" rel="noopener noreferrer" hidden></a>
    <textarea readonly aria-label="Prompt" hidden></textarea>
    <div class="agent-science">
      <a href="${import.meta.env.BASE_URL}agent/science.json" target="_blank" rel="noopener">Science ↗</a>
      <a href="${import.meta.env.BASE_URL}agent/references.json" target="_blank" rel="noopener">References ↗</a>
    </div>
  `;
  const tab = panel.querySelector<HTMLElement>('#agent-tab')!;
  const summary = panel.querySelector<HTMLElement>('.summary')!;
  const sharing = section.querySelector<HTMLElement>('.agent-sharing')!;
  const status = sharing.querySelector('span')!;
  const stop = section.querySelector<HTMLButtonElement>('.agent-disconnect')!;
  type Pending = PromiseWithResolvers<LiveSession | undefined> & { controller: AbortController };
  let current: Pending | undefined;

  function disconnect(message = '') {
    if (!current) return;
    current.controller.abort();
    current.resolve(undefined);
    current = undefined;
    delete window.galaxy;
    send({ type: 'agentActive', active: false });
    tab.classList.remove('connected');
    summary.setAttribute('aria-label', 'Simulation menu');
    sharing.hidden = true;
    questions.reset(message);
  }
  stop.addEventListener('click', () => {
    disconnect();
    section.querySelector<HTMLButtonElement>('[data-chat]')!.focus();
  });
  window.addEventListener('pagehide', () => disconnect());

  // Share the same handshake and request queue across consecutive launches.
  function connect() {
    if (current) return current.promise;
    const session = {
      ...Promise.withResolvers<LiveSession | undefined>(),
      controller: new AbortController(),
    };
    current = session;
    sharing.hidden = false;
    status.textContent = 'Connecting…';
    stop.textContent = 'Cancel';
    try {
      start(session);
    } catch {
      disconnect('Could not start live access. Try again.');
    }
    return session.promise;
  }

  function start(session: Pending) {
    const { signal } = session.controller;
    let timer = window.setTimeout(
      () => disconnect('Connection timed out. Please try again.'),
      12000
    );
    signal.addEventListener('abort', () => clearTimeout(timer));
    let expires = Date.now() + 3600_000;
    async function run(value: unknown, deadline = Date.now() + 11000) {
      if (signal.aborted || Date.now() >= Math.min(expires, deadline))
        throw new Error('Session or request expired.');
      const parsed = command.safeParse(value);
      if (!parsed.success) throw new Error('Invalid request. See capabilities.');
      const result = await dispatch(send, parsed.data, deadline);
      if (signal.aborted) throw new Error('Disconnected.');
      if ('error' in result) throw new Error(result.error);
      return result.data;
    }

    let ready = false;
    function activate(link?: string) {
      if (signal.aborted || ready) return;
      ready = true;
      clearTimeout(timer);
      timer = window.setTimeout(() => disconnect('Session expired.'), expires - Date.now());
      if (!link) {
        window.galaxy = {
          query: async (...[query, options]) => {
            if (typeof query !== 'string') throw new Error('Expected a query name.');
            return run(query === 'metrics' ? { ...options, query } : query);
          },
          execute: (action) => run(action),
          capabilities,
        };
      }
      send({ type: 'agentActive', active: true });
      summary.setAttribute('aria-label', 'Simulation menu, live access enabled');
      tab.classList.add('connected');
      status.textContent = 'Live access on';
      stop.textContent = 'Stop sharing';
      session.resolve({ link, signal });
    }

    if (!relay) return activate();
    const socket = new WebSocket(relay.replace(/^http/, 'ws') + '/connect');
    signal.addEventListener('abort', () => socket.close());
    socket.onclose = () => {
      if (signal.aborted) return;
      disconnect(
        ready
          ? 'The link closed. Try again to reconnect.'
          : 'Could not reach the live relay. Please try again.'
      );
    };
    let offset = 0;
    socket.onmessage = async ({ data }) => {
      if (signal.aborted) return;
      try {
        const msg = JSON.parse(data);
        if (!ready) {
          if (
            !/^[a-f0-9]{16}$/.test(msg.session) ||
            !Number.isFinite(msg.now) ||
            !Number.isFinite(msg.expires) ||
            msg.expires <= msg.now
          )
            throw new Error();
          offset = Date.now() - msg.now;
          expires = Math.min(expires, msg.expires + offset);
          activate(relay + '/s/' + msg.session);
          return;
        }
        if (typeof msg.id !== 'string' || !Number.isFinite(msg.deadline)) throw new Error();
        const result = await run(
          msg.command,
          Math.min(msg.deadline + offset, Date.now() + 11000)
        ).then(
          (data) => ({ data }),
          (error: Error) => ({ error: error.message })
        );
        if (!signal.aborted) socket.send(JSON.stringify({ id: msg.id, ...result }));
      } catch {
        disconnect('Invalid relay response.');
      }
    };
  }
  const questions = mountQuestions(section, connect);
  return questions.report;
}
