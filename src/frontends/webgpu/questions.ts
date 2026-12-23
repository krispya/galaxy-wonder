import { renderSVG } from 'uqr';
import { isLoopback } from '../../agent/relay';
import { openHandoff } from './handoff';
import type { Readout } from './readout';

const destinations = {
  chatgpt: 'https://chatgpt.com/?prompt=',
  claude: 'https://claude.ai/new?q=',
};

export const chatNames = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };

export type LiveSession = { signal: AbortSignal; link?: string };

export function chatLink(provider: keyof typeof destinations, question: string) {
  return destinations[provider] + encodeURIComponent(question);
}

// Keep commands in the session guide so the handoff also fits a phone QR code.
export function connectionPrompt(link?: string) {
  return [
    link
      ? 'Open my live Galaxy Wonder session. It replies with facts and links. Opening a link acts on my screen.\n' + link
      : 'In my Galaxy Wonder tab, run await window.galaxy.query("state"). Use window.galaxy.capabilities and window.galaxy.execute(action) for edits.',
    'Report live elapsed time and gas mass, or say if unavailable. ' +
      (link
        ? 'Then answer every message, even just “next”, by opening one link that shows me on screen.'
        : 'Then answer my questions by showing me on screen.') +
      ' Only change the simulation itself when I ask.',
  ].join('\n');
}

// Keep the phone link short enough to scan without a URL shortener or a server.
export function phoneQuestion(sample: Readout['sample'], link?: string) {
  if (link && !isLoopback(link)) return connectionPrompt(link);
  const number = (value: number) => Number(value.toPrecision(3));
  return [
    'Explain my simulated galaxy after ' + number(sample.elapsed) + ' Myr in simple terms.',
    'In solar masses, gas ' +
      number(sample.gas) +
      ', stars ' +
      number(sample.stars) +
      ', dark matter ' +
      number(sample.darkMatter) +
      (sample.hole ? ', black hole ' + number(sample.hole) : '') +
      '.',
    'Star formation ' + number(sample.formationRate / 1e6) + ' solar masses/year.',
  ].join(' ');
}

export function mountQuestions(
  section: HTMLElement,
  connect: () => Promise<LiveSession | undefined>
) {
  const phone = section.querySelector<HTMLButtonElement>('.agent-phone')!;
  const dialog = section.querySelector('dialog')!;
  const provider = dialog.querySelector('select')!;
  const code = dialog.querySelector('img')!;
  const hint = dialog.querySelector('p')!;
  const feedback = section.querySelector('.agent-feedback')!;
  const copy = section.querySelector<HTMLButtonElement>('.agent-question')!;
  const fallback = section.querySelector('textarea')!;
  const open = section.querySelector<HTMLAnchorElement>('.agent-open')!;
  let latest: Readout | undefined;
  let copyTimer: number | undefined;

  function clear(message = '') {
    clearTimeout(copyTimer);
    copy.textContent = 'Copy prompt';
    feedback.textContent = message;
    fallback.value = '';
    fallback.hidden = open.hidden = true;
    open.removeAttribute('href');
  }

  function start() {
    clear();
    return connect();
  }

  // Start writing during the click, even when the relay is still assigning a link.
  async function copyText(value: Promise<string | undefined>) {
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        const content = value.then((text) => {
          if (!text) throw new Error('Cancelled');
          return new Blob([text], { type: 'text/plain' });
        });
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        const text = await value;
        if (!text) return;
        await navigator.clipboard.writeText(text);
      }
      return true;
    } catch {
      const text = await value;
      if (!text) return;
      fallback.value = text;
      fallback.hidden = false;
      fallback.select();
      fallback.scrollIntoView({ block: 'nearest' });
      feedback.textContent = 'Copy the selected text.';
      return false;
    }
  }

  copy.addEventListener('click', async () => {
    if (!latest) return;
    const session = start();
    const copied = await copyText(session.then((live) => live && connectionPrompt(live.link)));
    if (!copied || (await session)?.signal.aborted) return;
    copy.textContent = 'Copied ✓';
    copyTimer = window.setTimeout(() => (copy.textContent = 'Copy prompt'), 2000);
  });

  for (const button of section.querySelectorAll<HTMLButtonElement>('[data-chat]')) {
    button.addEventListener('click', async () => {
      if (!latest) return;
      const name = button.dataset.chat as keyof typeof chatNames;
      const label = chatNames[name];
      const session = start();
      const question = session.then((live) => live && connectionPrompt(live.link));
      const copied = name === 'gemini' ? copyText(question) : true;

      // Reserve the tab while the user gesture is active. Navigate only after
      // the simulator has a working link to include in the prompt.
      const tab = openHandoff(label, latest.sample.elapsed);
      const [prompt, success, live] = await Promise.all([question, copied, session]);
      if (!prompt || !live || live.signal.aborted) {
        tab?.close();
        return;
      }
      const url = name === 'gemini' ? 'https://gemini.google.com/app' : chatLink(name, prompt);
      if (tab && success) {
        if (tab.closed) return;
        tab.location.replace(url);
        feedback.textContent =
          name === 'gemini' ? 'Paste the copied prompt in Gemini.' : `Send the prompt in ${label}, then try “Give me a tour.”`;
      } else {
        tab?.close();
        if (success) feedback.textContent = 'Your prompt is ready.';
        open.href = url;
        open.textContent = `Open ${label} ↗`;
        open.hidden = false;
      }
    });
  }

  // Freeze the measurements while the phone camera focuses on the code.
  let question = '';
  function showCode() {
    if (!question || !dialog.open) return;
    code.hidden = true;
    try {
      const url = chatLink(provider.value as keyof typeof destinations, question).replaceAll(
        '%20',
        '+'
      );
      // Keep module edges sharp when the QR code scales to a narrow screen.
      const svg = renderSVG(url, { border: 4, ecc: 'M' }).replace(
        '<svg ',
        '<svg shape-rendering="crispEdges" '
      );
      code.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      code.hidden = false;
      hint.textContent = 'Point your phone camera at the code and tap the link.';
    } catch {
      hint.textContent = 'Could not make a code. Try opening the chat here instead.';
    }
  }
  phone.addEventListener('click', async () => {
    if (!latest) return;
    const { sample } = latest;
    question = '';
    code.hidden = true;
    hint.textContent = 'Connecting…';
    dialog.showModal();
    const live = await start();
    if (!live || !dialog.open) return;
    question = phoneQuestion(sample, live.link);
    showCode();
  });
  provider.addEventListener('change', showCode);
  dialog.addEventListener('keydown', (event) => event.stopPropagation());

  return {
    reset(message: string) {
      clear(message);
      question = '';
      dialog.close();
      code.removeAttribute('src');
    },
    report(data: Readout) {
      if (!latest) {
        section.querySelector<HTMLElement>('.agent-ask')!.hidden = false;
        section.querySelector<HTMLElement>('.agent-loading')!.hidden = true;
      }
      latest = data;
    },
  };
}
