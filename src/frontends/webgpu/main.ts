import { attachCameraControls } from './camera/controls';
import { mountPanel } from './panel';
import type { SendInput } from './view';

if (import.meta.env.PROD && !window.crossOriginIsolated && window === window.top && navigator.gpu) {
  const workers = navigator.serviceWorker;
  if (workers && !workers.controller) {
    // Only the next navigation gets the isolation headers. Don't mount an
    // interactive menu that a late service worker reload would reset.
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(continueWithoutIsolation, 4000);
      function reload() {
        clearTimeout(timer);
        location.reload();
      }
      function continueWithoutIsolation() {
        clearTimeout(timer);
        workers.removeEventListener('controllerchange', reload);
        resolve();
      }
      workers.addEventListener('controllerchange', reload, { once: true });
      workers.register(`${import.meta.env.BASE_URL}isolation.js`).catch((error) => {
        console.warn(error);
        continueWithoutIsolation();
      });
    });
  }
}

let canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);

async function connect(): Promise<SendInput> {
  if (canvas.transferControlToOffscreen) {
    const worker = new Worker(new URL('./render-worker.ts', import.meta.url), { type: 'module' });
    const offscreen = canvas.transferControlToOffscreen();
    const ready = await new Promise<boolean>((resolve) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => resolve(false);
      worker.postMessage(offscreen, [offscreen]);
    });
    if (ready) {
      worker.onerror = null;
      worker.onmessage = ({ data }) => report(data);
      return (input) => worker.postMessage(input, input.type === 'agent' ? [input.port] : []);
    }
    worker.terminate();
    // A transferred canvas cannot acquire another context.
    const replacement = document.createElement('canvas');
    canvas.replaceWith(replacement);
    canvas = replacement;
  }

  const { startView } = await import('./view');
  return startView(canvas, (data) => report(data));
}

const send = await connect().catch((error) => {
  const notice = document.createElement('p');
  notice.className = 'panel';
  notice.textContent =
    'Galaxy Wonder could not start. Use a browser with WebGPU and hardware acceleration enabled.';
  canvas.replaceWith(notice);
  throw error;
});
const report = mountPanel(send);
attachCameraControls(canvas, send);

function resize() {
  send({
    type: 'resize',
    width: Math.max(canvas.clientWidth, 1),
    height: Math.max(canvas.clientHeight, 1),
    ratio: Math.min(window.devicePixelRatio, 2),
  });
}
resize();
window.addEventListener('resize', resize);

function visibility() {
  send({ type: 'visibility', hidden: document.hidden });
}
visibility();
document.addEventListener('visibilitychange', visibility);
