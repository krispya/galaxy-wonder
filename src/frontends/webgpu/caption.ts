import type { Readout } from './readout';
import type { Card } from './tour';
import type { SendInput } from './view';

/** A card for the words of a tour, with buttons to go at your own pace. */
export function mountCaption(panel: HTMLElement, send: SendInput) {
  const card = document.createElement('section');
  card.className = 'caption';
  card.setAttribute('aria-label', 'Tour');
  card.hidden = true;
  card.innerHTML = `
    <button class="caption-close" aria-label="Close">×</button>
    <div role="status"><h2></h2><p></p></div>
    <div class="caption-steps">
      <button>‹ Back</button>
      <span></span>
      <button></button>
    </div>
  `;
  panel.appendChild(card);
  const title = card.querySelector('h2')!;
  const words = card.querySelector('p')!;
  const steps = card.querySelector<HTMLElement>('.caption-steps')!;
  const count = steps.querySelector('span')!;
  const [back, next] = steps.querySelectorAll('button');
  let shown: Card | undefined;
  // While paused, back returns to the stop the user left.
  back.addEventListener('click', () =>
    send({ type: 'tour', stop: (shown?.paused && shown.number) || 'back' })
  );
  next.addEventListener('click', () => send({ type: 'tour', stop: 'next' }));
  card
    .querySelector('.caption-close')!
    .addEventListener('click', () => send({ type: 'tour', stop: 'end' }));

  return ({ caption }: Readout) => {
    if (JSON.stringify(caption) === JSON.stringify(shown)) return;
    shown = caption;
    card.hidden = !caption;
    if (!caption) return;
    const { number, of, paused, leading } = caption;
    title.textContent = caption.title ?? '';
    title.hidden = !caption.title;
    words.textContent = caption.text;
    steps.hidden = !number;
    back.disabled = number === 1 && !paused;
    back.textContent = paused ? '‹ Stop ' + number : '‹ Back';
    count.textContent = leading ? 'Stop ' + number : number + ' of ' + of;
    next.textContent = number === of ? 'Done' : 'Next ›';
  };
}
