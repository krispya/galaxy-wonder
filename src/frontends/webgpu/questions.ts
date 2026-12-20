import { isLoopback } from '../../agent/relay';
import type { Readout } from './readout';

const destinations = {
  chatgpt: 'https://chatgpt.com/?prompt=',
  claude: 'https://claude.ai/new?q=',
};

export type LiveSession = { signal: AbortSignal; link?: string };

export function chatLink(provider: keyof typeof destinations, question: string) {
  return destinations[provider] + encodeURIComponent(question);
}

// Don't embed the answer. The assistant must read the selected galaxy before
// it can report a measurement or confirm that it reached the session.
export function connectionPrompt(link?: string) {
  return [
    'Connect to my live Galaxy Wonder simulation.',
    link
      ? link +
        '\nRead this session now with HTTP GET. If you have the Galaxy Wonder tools, you can call observe_galaxy with this URL as session and "state" as query.'
      : 'In my open Galaxy Wonder tab, run await window.galaxy.query("state"). Use window.galaxy.capabilities and window.galaxy.execute(action) for requested changes.',
    'Confirm by reporting the elapsed time in Myr and gas mass in solar masses from the live response. If you cannot read it, say so.',
    'Use the same link for fresh readings and follow-up questions. Only make changes I request.',
  ].join('\n');
}

// Keep the phone link short enough to scan without a URL shortener or a server.
export function phoneQuestion(sample: Readout['sample'], link?: string) {
  if (link && !isLoopback(link)) {
    return (
      'Connect to my live Galaxy Wonder simulation. Read this URL and report elapsed time and gas mass to confirm. Only edit if asked.\n' +
      link
    );
  }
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
      const name = button.dataset.chat as keyof typeof destinations | 'gemini';
      const session = start();
      const question = session.then((live) => live && connectionPrompt(live.link));
      const copied = name === 'gemini' ? copyText(question) : true;

      // Reserve the tab while the user gesture is active. Navigate only after
      // the simulator has a working link to include in the prompt.
      const tab = window.open('about:blank', '_blank');
      if (tab) {
        tab.opener = null;
        tab.document.title = 'Galaxy Wonder';
        tab.document.body.textContent = 'Connecting to your galaxy…';
      }
      const [prompt, success, live] = await Promise.all([question, copied, session]);
      if (!prompt || !live || live.signal.aborted) {
        tab?.close();
        return;
      }
      const url = name === 'gemini' ? 'https://gemini.google.com/app' : chatLink(name, prompt);
      if (tab && success) {
        if (!tab.closed) tab.location.replace(url);
      } else {
        tab?.close();
        open.href = url;
        open.textContent = 'Open ' + button.firstChild!.textContent;
        open.hidden = false;
      }
    });
  }

  // Freeze the measurements while the phone camera focuses on the code.
  let question = '';
  async function showCode() {
    if (!question) return;
    code.hidden = true;
    hint.textContent = 'Preparing code…';
    try {
      const { renderSVG } = await import('uqr');
      if (!question || !dialog.open) return;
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
    void showCode();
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
