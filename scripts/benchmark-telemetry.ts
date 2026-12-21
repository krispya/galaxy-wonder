// Run with node --import tsx scripts/benchmark-telemetry.ts
// To inspect V8, add --print-bytecode --print-bytecode-filter=observeMetrics before --import.
import { observeMetrics } from '../src/agent/observe';
import type { MetricsQuery } from '../src/agent/protocol';
import { cosmosActions } from '../src/cosmos/actions';
import { maxMetricSamples } from '../src/measurements/metrics';
import { measureGalaxy } from '../src/measurements/systems';
import { MeasurementHistory } from '../src/measurements/traits';
import { physics } from '../src/schedule';
import { createWorld } from '../src/world';

function median(values: number[]) {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

// Keep initial conditions and adaptive steps comparable across revisions.
let seed = 77831;
Math.random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const world = createWorld();
cosmosActions(world).initialize();
const history = world.get(MeasurementHistory)!;
const durations: number[] = [];
for (let step = 0; step < 40; step++) {
  for (const system of physics) {
    if (system !== measureGalaxy) {
      system(world);
      continue;
    }
    const previous = history.at(-1);
    const start = performance.now();
    system(world);
    const ms = performance.now() - start;
    if (previous !== history.at(-1)) durations.push(ms);
  }
}
console.log(`${durations.length} galaxy measurements, median ${median(durations).toFixed(3)} ms`);

// Fill the history as paused edits would. Time only the worker's field projection.
while (history.length < maxMetricSamples) measureGalaxy(world, true);
const fields: MetricsQuery['fields'] = [
  'meanGasTemperatureK',
  'hotGasMass',
  'metallicity',
  'supernovaePerMyr',
  'newMetalsPerMyr',
  'gasReturnPerMyr',
  'meanStellarAgeMyr',
  'gasMass',
];
function poll(label: string, calls: number, after?: number) {
  const query: MetricsQuery = { query: 'metrics', fields, after };
  const timings: number[] = [];
  let rows = 0;
  for (let batch = 0; batch < 12; batch++) {
    const start = performance.now();
    for (let i = 0; i < calls; i++) rows += observeMetrics(world, 1, query).data!.samples.length;
    if (batch >= 3) timings.push(((performance.now() - start) * 1000) / calls);
  }
  console.log(`${label}, ${rows / (12 * calls)} rows, median ${median(timings).toFixed(3)} µs per poll`);
}
poll('Current cursor', 5000, history.at(-1)!.id);
poll('Latest sample', 5000);
poll('Full history', 150, 0);
world.destroy();
