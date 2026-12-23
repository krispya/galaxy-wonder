import type { Readout } from './readout';

type Highlight = Readout['highlights'][number];

/** Stack the words for a black hole's parts beside it, in the order their lines leave the hole.
 * Words on the left start below the menu. */
export function placeWords(highlights: Highlight[], width: number, height: number) {
  const words = new Map<string, { x: number; y: number; left: boolean }>();
  // Matches the widths in styles.css, where words wrap sooner on a narrow screen.
  const narrow = width < 700;
  const room = narrow ? 130 : 230;
  const gap = narrow ? 48 : 44;
  const pointers = highlights.filter((highlight) => highlight.callout && highlight.visible);
  const sides = new Map<string, Highlight[]>();
  for (const pointer of pointers) {
    const { center } = pointer.callout!;
    const left = pointer.x < center.x - 0.005;
    const side = left + ' ' + center.x + ' ' + center.y;
    sides.set(side, [...(sides.get(side) ?? []), pointer]);
  }
  for (const [side, list] of sides) {
    const left = side.startsWith('true');
    const { center, reach } = list[0].callout!;
    const cx = center.x * width;
    const cy = center.y * height;
    const out = reach * height;
    list.sort((a, b) => a.y - b.y);
    const rows = (list.length - 1) * gap;
    const x = left ? Math.max(cx - 0.8 * out, room) : Math.min(cx + out, width - room);
    let y = left ? cy + 0.9 * out : cy - rows / 2;
    y = Math.max(24, Math.min(y, height - rows - 60));
    list.forEach(({ key }, i) => words.set(key, { x, y: y + i * gap, left }));
  }
  return words;
}

/** Draw what an agent labelled over the galaxy, without getting in the way of a drag. */
export function mountHighlights(panel: HTMLElement) {
  const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lines.setAttribute('class', 'pointers');
  lines.setAttribute('aria-hidden', 'true');
  panel.prepend(lines);
  const rings = new Map<string, { ring: HTMLElement; line?: SVGPathElement }>();
  return ({ highlights }: Readout) => {
    for (const [key, { ring, line }] of rings) {
      if (highlights.some((highlight) => highlight.key === key)) continue;
      ring.remove();
      line?.remove();
      rings.delete(key);
    }
    if (!highlights.length) return;
    const { innerWidth: width, innerHeight: height } = window;
    const words = placeWords(highlights, width, height);
    for (const { key, target, label, x, y, size, visible, callout } of highlights) {
      let entry = rings.get(key);
      if (!entry) {
        const ring = document.createElement('div');
        ring.className = (callout ? 'callout ' : 'ring ') + target;
        ring.setAttribute('role', 'note');
        ring.append(document.createElement('span'));
        lines.after(ring);
        entry = { ring };
        if (callout) {
          entry.line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          lines.append(entry.line);
        }
        rings.set(key, entry);
      }
      const { ring, line } = entry;
      const name = ring.firstElementChild!;
      if (name.textContent !== label) name.textContent = label;
      ring.hidden = !visible;
      const at = words.get(key);
      if (at && line) {
        const px = x * width;
        const py = y * height;
        ring.classList.toggle('left', at.left);
        ring.style.left = at.x + 'px';
        ring.style.top = at.y + 'px';
        const end = at.x + (at.left ? 6 : -6);
        line.setAttribute('d', `M${px - 2.5} ${py}a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0M${px} ${py}L${end} ${at.y}`);
        continue;
      }
      ring.style.left = x * 100 + '%';
      ring.style.top = y * 100 + '%';
      ring.style.setProperty('--size', size * 100 + 'vh');
    }
  };
}
