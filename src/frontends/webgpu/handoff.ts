// Paint the reserved tab immediately. It needs no network requests or session details.
export function openHandoff(provider: string, elapsed: number) {
  const tab = window.open('about:blank', '_blank');
  if (!tab) return null;
  tab.opener = null;
  const doc = tab.document;
  doc.documentElement.lang = 'en';
  doc.documentElement.style.colorScheme = 'dark';
  doc.title = `Galaxy Wonder · ${provider}`;
  const viewport = document.querySelector('meta[name="viewport"]');
  const icon = document.querySelector('link[rel="icon"]');
  if (viewport) doc.head.append(viewport.cloneNode());
  if (icon) doc.head.append(icon.cloneNode());
  doc.body.innerHTML = `
    <style>
      body {
        margin: 0;
        min-height: 100dvh;
        display: grid;
        place-items: center;
        background: #000;
        color: white;
        text-align: center;
        font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace;
      }
      main { padding: 20px 0 60px; }
      canvas {
        display: block;
        width: min(320px, 90vw, 68dvh);
        margin: auto;
        background: radial-gradient(ellipse closest-side, #152033, transparent);
      }
      header { color: #a9b8cd; letter-spacing: .08em; }
      h1 { margin: 9px 0 0; font-size: 18px; font-weight: normal; }
      @media (prefers-reduced-motion: no-preference) {
        canvas { animation: breathe 1.8s ease-in-out infinite alternate; }
        @keyframes breathe { to { filter: brightness(1.45); } }
      }
    </style>
    <main>
      <canvas width="640" height="332" aria-hidden="true"></canvas>
      <header>GALAXY WONDER · ${(elapsed / 1000).toFixed(3)} Gyr</header>
      <h1 role="status"></h1>
    </main>`;
  doc.querySelector('h1')!.textContent = `Opening ${provider}…`;
  const context = doc.querySelector('canvas')!.getContext('2d');
  if (context) drawGalaxy(context);
  return tab;
}

// A small spiral disk drawn once from a fixed sequence, independent of the physics.
function drawGalaxy(ctx: CanvasRenderingContext2D) {
  ctx.translate(320, 166);
  ctx.rotate(-0.28);
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 88);
  glow.addColorStop(0, '#ffdec1');
  glow.addColorStop(0.25, '#a885693e');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(-88, -88, 176, 176);
  let seed = 17;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  for (let i = 0; i < 6200; i++) {
    const r = random() ** 1.5;
    const a = (i % 2) * Math.PI + 7 * Math.log1p(2 * r) + (random() - random()) * 1.3;
    const x = 285 * r * Math.cos(a) + 24 * (random() - random());
    const y = 114 * r * Math.sin(a) + 17 * (random() - random());
    const size = 0.7 + random() ** 5 * 2.2;
    ctx.fillStyle = r < 0.13 ? '#ffe6cb' : '#afceff';
    ctx.globalAlpha = (1 - r * r) * (0.18 + random() ** 4 * 0.82);
    ctx.fillRect(x, y, size, size);
  }
}
