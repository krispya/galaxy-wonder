// Logarithmic shells resolve about 10 pc at the nucleus and 1% in the outskirts.
// Rounding changes shells at half integers. Leave a small margin at each edge so the
// original log calculation always decides close calls, including floating-point ties.
const shellCount = 1024;
const interior = 0.5 - 1e-6;
const inner2 = new Float64Array(shellCount);
const outer2 = new Float64Array(shellCount);
for (let i = 0; i < shellCount; i++) {
  inner2[i] = i === 0 ? 0 : Math.expm1((i - interior) / 100) ** 2;
  outer2[i] = Math.expm1((i + interior) / 100) ** 2;
}

/** Rebuild the mass histogram on every reading. Only the previous shell index is a hint. */
export function massProfile() {
  const shells = new Float64Array(shellCount);
  let previous = new Uint16Array(0);
  return {
    reset(count: number) {
      shells.fill(0);
      // Grow in blocks so newborn stars don't force an allocation on every reading.
      if (previous.length < count) previous = new Uint16Array(Math.ceil(count / 1024) * 1024);
    },

    add(row: number, x: number, y: number, z: number, mass: number) {
      const r2 = x * x + y * y + z * z;
      let shell = previous[row];
      if (!(r2 >= inner2[shell] && r2 <= outer2[shell])) {
        shell = Math.min(Math.round(100 * Math.log1p(Math.sqrt(r2))), shellCount - 1);
        previous[row] = shell;
      }
      shells[shell] += mass;
    },

    radiusAt(mass: number) {
      let shell = 0;
      let enclosed = shells[0];
      while (enclosed < mass && shell < shellCount - 1) enclosed += shells[++shell];
      return Math.expm1(shell / 100);
    },
  };
}
