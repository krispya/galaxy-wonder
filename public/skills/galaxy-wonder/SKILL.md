---
name: galaxy-wonder
description: Reads measurements and changes views for shared Galaxy Wonder sessions. Answers questions about the halo, supernovae, gas return and enrichment.
---

# Galaxy Wonder

## Read the galaxy

GET the user's `/s/…` link. Confirm with `elapsed` (Myr) and `measurements.gasMass` (solar masses). Reuse the link. If it expired, request a fresh link from **Agent → Copy prompt**.

Answer questions without making changes. For halo size, report `measurements.darkMatterRadius90`, the radius in kpc enclosing 90% of the dark matter. See `session.science` for models and `session.references` for papers.

## Follow a trend

Read `metrics.fields` from `session.capabilities` for names and units. Request one to eight fields from `session.metrics`, for example `?fields=formationRate,supernovaePerMyr,hotGasMass,metallicity&after=0`. With MCP, use `poll_galaxy` with the session link, a `fields` array and optional `after`.

- Omit `after` for the latest reading. Use `after=0` for up to 128 retained readings. To catch up, pass the previous `cursor` or the full state's `measurements.cursor` as `after`. An empty `samples` array means the run has no new readings. If `truncated` is true, earlier readings are missing.
- Use each row's `elapsed` time in Myr. A row marked `edited` follows a particle edit or black hole spawn and may share a timestamp with another row. Check for edits when explaining sudden changes.
- Explosion counts and deposited masses accumulate since the run began. Subtract consecutive totals to isolate an interval. Stellar feedback rates use a rolling window of about 10 Myr. Request `durationMyr` for its exact length. A null value means the measurement is unavailable.
- Compare `hotGasMass` (gas at or above one million K) with `supernovaePerMyr` and `blackHoleAccretionRate`. Both stars and black holes can heat the gas. A shared trend alone leaves the source uncertain.

## Explain supernovae and enrichment

- For what is in view, read `camera.flashes`. A blue-white spiked flash represents one stellar population's core-collapse burst. A warmer, longer flash represents a black hole outburst. Counts cover active flash centers in the frame before lensing and obscuration. Flash lifetimes use viewing seconds, so faster playback can show more flashes at once. The camera reports `null` for flashes while the tab is hidden.
- For how many explosions occurred, report `stellarFeedback.sinceStart` or `stellarFeedback.recent` and give the simulated time span. `coreCollapseBursts` counts stellar populations, `coreCollapseSupernovae` estimates their individual explosions, and `typeIaSupernovae` is a fractional model expectation. Compare `recent.supernovaePerMyr` with the lifetime average when asked whether the current rate is high.
- For how much gas and metal was added, use `gasReturned`, `metalsReturned` and `newMetalsReturned` in solar masses. `typeIaEjecta` is the separately tracked Type Ia contribution and is included in all three masses. Core-collapse ejecta are part of the combined stellar return with winds and planetary nebulae.
- For how fast metallicity is changing, use `recent.metallicityChangePerMyr` and `measurements.metallicity`, both expressed as gas metal mass fractions (per Myr for the change). Multiply the change by 100 for percentage points per Myr. The measured net trend includes changes to which gas remains, alongside newly deposited metals. The `stellar-feedback` science topic explains the model and its limits.

## Change the view when asked

POST one command to `session.actions` with `Content-Type: application/json`. Leave particle counts unchanged.

| Request | Command |
| --- | --- |
| Show dark matter | `{"action":"setView","target":"halo"}` |
| Show the galaxy | `{"action":"setView","target":"galaxy"}` |
| Frame the gas | `{"action":"setView","target":"gas"}` |
| Show dark matter without zooming | `{"action":"setView","darkMatterVisible":true}` |
| Hide dark matter | `{"action":"setView","darkMatterVisible":false}` |
| Frame 20 kpc | `{"action":"setView","spanKpc":20}` |

Confirm the setting from `camera.darkMatterVisible` and `camera.spanKpc` in the reply. Skip extra zooms while `camera.rendered` catches up.

If `camera.tabVisible` is false, stop polling and ask the user to return to the same tab. The blue overlay maps dark matter.

For other requested edits, check `session.capabilities`. After a timeout, read state before retrying.

## Using MCP instead of HTTP

Use `observe_galaxy` (query `state`) and `change_galaxy` (same command) with the link as `session`. Use `galaxy_science` for models, references and capabilities.
