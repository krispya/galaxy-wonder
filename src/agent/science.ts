import {
  DISK_VISCOSITY,
  PAIR_SOFTENING,
  RADIATIVE_EFFICIENCY,
  SEED_MASS,
} from '../black-holes/config';
import { OPENING_ANGLE, SOFTENING } from '../gravity/config';
import { BARYON_FRACTION, HALO_MASS, HUBBLE, SPIN } from '../halo/config';

export const science = [
  {
    topic: 'black-hole-accretion',
    title: 'Why inflow and black hole growth differ',
    model:
      'Gas crossing the sampling shell can still orbit the hole. Equation 11 of Rosas-Guevara et al. (2015) reduces the Bondi rate when angular momentum slows the inward transport.',
    equation:
      'accretionRate = min(Bondi × min(1, (soundSpeed / rotationSpeed)^3 / diskViscosity), Eddington, supplyLimit)',
    parameters: { diskViscosity: DISK_VISCOSITY, radiativeEfficiency: RADIATIVE_EFFICIENCY },
    interpretation:
      'Compare inflowRate, accretionRate and eddingtonRatio. The hole gains only the fraction 1 − radiativeEfficiency of the accreted mass.',
    limitation:
      'Viscosity is a calibrated parameter. The disk is unresolved. Shell inflow alone cannot identify which cap was active.',
    implementation: 'src/black-holes/accretion.ts',
    references: [
      'https://doi.org/10.1093/mnras/stv2056',
      'https://doi.org/10.1093/mnras/112.2.195',
      'https://arxiv.org/abs/1407.7040',
    ],
  },
  {
    topic: 'black-hole-anatomy',
    title: 'What the close-up of a black hole shows',
    model:
      'Light is traced back from the eye through the curved space around a black hole that does not spin. Each ray lights up wherever it crosses the accretion disk, so one disk appears several times.',
    equation: "u'' = 3u² − u, with u = GM / (c² r)",
    parameters: {
      horizonRadius: 2,
      photonSphereRadius: 3,
      shadowRadius: 5.2,
      innermostStableOrbitRadius: 6,
      drawnDiskRadius: 56,
      unitOfRadii: 'gravitationalRadius',
    },
    parts: {
      shadow:
        'Light aimed inside this circle falls in. It is 2.6 times as wide as the horizon because gravity pulls in light that would otherwise pass by.',
      photonRing:
        'Light that circled the hole at least halfway before escaping. It hugs the edge of the shadow.',
      innerEdge:
        'The innermost stable orbit. Closer in, gas can no longer circle and plunges into the hole.',
      disk: 'Gas spiraling in. Friction heats it, and the inner parts are the hottest.',
      farSide:
        'The disk behind the hole. Its light is bent over the top, so a flat disk looks like an arch.',
      brightSide:
        'Gas here moves toward us at a good fraction of the speed of light, which brightens its light. The opposite side dims.',
    },
    interpretation:
      'Multiply a radius by gravitationalRadius for kpc. Compare camera.diskInclination: the arch and the brighter side stand out near 90 degrees and fade near 0. eddingtonRatio tells a bright thin disk from a dim swollen flow.',
    limitation:
      'The hole does not spin here, and real ones usually do. The galaxy simulation cannot resolve the disk. It sets the mass, feeding rate and orientation, while the streaks are illustrative.',
    implementation: 'src/frontends/webgpu/accretion-disk.ts',
    references: [
      'https://arxiv.org/abs/1906.00873',
      'https://ui.adsabs.harvard.edu/abs/1979A%26A....75..228L/abstract',
    ],
  },
  {
    topic: 'black-hole-mergers',
    title: 'When two black holes become one',
    model:
      'The simulation tests both distance and softened orbital binding energy. A close flyby can leave two separate holes.',
    parameters: {
      captureRadiusKpc: 2 * PAIR_SOFTENING,
      maximumSemimajorAxisKpc: 4 * PAIR_SOFTENING,
    },
    interpretation:
      'Look for the earlier ID in blackHoles and the absorbed IDs in mergedIds. The remnant carries the combined mass and linear momentum.',
    limitation:
      'These cutoffs reflect numerical resolution. The model skips the final binary inspiral, gravitational wave mass loss and recoil.',
    implementation: 'src/black-holes/pairs.ts',
    references: ['https://doi.org/10.1038/287307a0', 'https://arxiv.org/abs/2104.00021'],
  },
  {
    topic: 'star-formation',
    title: 'When gas turns into stars',
    model:
      'The EAGLE density threshold falls as metals enrich the gas. Eligible cool gas forms stars stochastically using a pressure law based on the Kennicutt surface density relation.',
    equation:
      'threshold in H/cm³ = min(0.1 × (max(metal mass fraction, 1e-10) / 0.002)^(-0.64), 10)',
    interpretation:
      'formationRate is the birth mass of particles younger than 10 Myr divided by the smaller of 10 Myr and the elapsed time. Divide by 1e6 for solar masses/year.',
    limitation:
      'A star particle represents a stellar population. Low particle counts give noisy rates.',
    implementation: 'src/stars/systems.ts',
    references: [
      'https://doi.org/10.1086/305588',
      'https://arxiv.org/abs/0709.0292',
      'https://arxiv.org/abs/1407.7040',
    ],
  },
  {
    topic: 'stellar-feedback',
    title: 'Supernovae, gas return and metal enrichment',
    model:
      'Each stellar population has a core-collapse heating burst at age 30 Myr. Its birth mass estimates the number of individual explosions. Stars also return gas and metals continuously, including ejecta from an age-dependent Type Ia rate.',
    interpretation:
      'A blue-white spiked flash marks a core-collapse burst. A brighter, longer warm-colored flash marks a black hole outburst. Compare stellarFeedback.recent with sinceStart to put the recent rate in context. Type Ia ejecta are counted as newly made metals and contribute directly to enrichment. The measured gas metallicity trend also responds to changes in the gas inventory.',
    limitation:
      'Continuous return combines winds, planetary nebulae and supernovae in one stellar mass-loss prescription, with Type Ia ejecta accounted for separately. Core-collapse ejecta share that combined return. Type Ia counts are model expectations.',
    implementation: 'src/stars/systems.ts and src/stars/enrichment.ts',
    references: [
      'https://arxiv.org/abs/1203.5667',
      'https://doi.org/10.1088/0004-637X/734/1/48',
      'https://arxiv.org/abs/1407.7040',
      'https://arxiv.org/abs/1111.4492',
    ],
  },
  {
    topic: 'initial-conditions',
    title: 'An isolated halo',
    model:
      'A rotating gas halo and a collisionless dark matter halo are sampled with cosmological parameters inspired by Planck and halo spin from Bullock et al.',
    parameters: {
      haloMassSolar: HALO_MASS,
      hubbleKmPerSecondPerMpc: HUBBLE,
      baryonFraction: BARYON_FRACTION,
      spin: SPIN,
      seedMassSolar: SEED_MASS,
    },
    interpretation:
      'elapsed is time since initialization in Myr. Changing particle counts changes mass in this run.',
    limitation:
      'The halo evolves in isolation. Elapsed time does not determine a cosmological redshift.',
    implementation: 'src/cosmos/actions.ts',
    references: [
      'https://arxiv.org/abs/1807.06209',
      'https://arxiv.org/abs/astro-ph/0011001',
      'https://arxiv.org/abs/astro-ph/0411108',
    ],
  },
  {
    topic: 'gravity',
    title: 'Gravity and numerical resolution',
    model:
      'The tree groups distant particles using an opening angle. Softening limits the force at short distances.',
    parameters: {
      openingAngle: OPENING_ANGLE,
      softeningKpc: SOFTENING,
      pairSofteningKpc: PAIR_SOFTENING,
    },
    interpretation:
      'Black holes use a smaller softening length for close interactions. The API reports physical positions before display smoothing.',
    limitation:
      'Zooming in does not improve force resolution. A simulated merger is a numerical event, not a resolved gravitational waveform.',
    implementation: 'src/gravity/config.ts',
    references: [
      'https://doi.org/10.1038/324446a0',
      'https://arxiv.org/abs/astro-ph/0201544',
      'https://arxiv.org/abs/astro-ph/0505010',
    ],
  },
];
