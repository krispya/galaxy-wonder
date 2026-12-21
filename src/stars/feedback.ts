import { trait, type World } from 'koota';

export const MEASUREMENT_INTERVAL_MYR = 0.5;
const RECENT_MYR = 10;

function createTotals() {
  return {
    coreCollapseBursts: 0,
    coreCollapseSupernovae: 0,
    typeIaSupernovae: 0,
    gasReturned: 0,
    metalsReturned: 0,
    newMetalsReturned: 0,
    typeIaEjecta: 0,
  };
}

type Sample = {
  elapsed: number;
  metallicity: number | null;
  totals: ReturnType<typeof createTotals>;
};

export const StellarFeedback = trait(() => ({
  totals: createTotals(),
  latest: null as Sample | null,
  history: [] as Sample[],
}));

export function sampleStellarFeedback(world: World, elapsed: number, metallicity: number | null) {
  const feedback = world.get(StellarFeedback)!;
  const sample = { elapsed, metallicity, totals: { ...feedback.totals } };
  feedback.latest = sample;
  const { history } = feedback;
  const last = history.at(-1);
  if (last?.elapsed === elapsed) history[history.length - 1] = sample;
  else if (!last || elapsed - last.elapsed >= MEASUREMENT_INTERVAL_MYR) history.push(sample);

  // Keep one baseline at or before the start of the window. Extra measurements after edits
  // can update the endpoint, but only enter the history at the normal sampling cadence.
  while (history.length > 1 && history[1].elapsed <= elapsed - RECENT_MYR) history.shift();
}

export function observeStellarFeedback(world: World) {
  const { totals, latest: end, history } = world.get(StellarFeedback)!;
  const sinceStart = { ...totals };
  const start = history[0];
  if (!start || !end || end.elapsed <= start.elapsed) return { sinceStart, recent: null };

  const durationMyr = end.elapsed - start.elapsed;
  const coreCollapseSupernovae =
    end.totals.coreCollapseSupernovae - start.totals.coreCollapseSupernovae;
  const typeIaSupernovae = end.totals.typeIaSupernovae - start.totals.typeIaSupernovae;
  const gasReturned = end.totals.gasReturned - start.totals.gasReturned;
  const newMetalsReturned = end.totals.newMetalsReturned - start.totals.newMetalsReturned;
  return {
    sinceStart,
    recent: {
      fromMyr: start.elapsed,
      toMyr: end.elapsed,
      durationMyr,
      coreCollapseBursts: end.totals.coreCollapseBursts - start.totals.coreCollapseBursts,
      coreCollapseSupernovae,
      typeIaSupernovae,
      gasReturned,
      metalsReturned: end.totals.metalsReturned - start.totals.metalsReturned,
      newMetalsReturned,
      typeIaEjecta: end.totals.typeIaEjecta - start.totals.typeIaEjecta,
      supernovaePerMyr: (coreCollapseSupernovae + typeIaSupernovae) / durationMyr,
      gasReturnPerMyr: gasReturned / durationMyr,
      newMetalsPerMyr: newMetalsReturned / durationMyr,
      metallicityChangePerMyr:
        start.metallicity === null || end.metallicity === null
          ? null
          : (end.metallicity - start.metallicity) / durationMyr,
    },
  };
}
