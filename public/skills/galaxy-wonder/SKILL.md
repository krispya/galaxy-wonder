---
name: galaxy-wonder
description: Reads measurements, changes views and points things out in shared Galaxy Wonder sessions. Answers questions about the halo, supernovae, gas return and enrichment by showing them on the user's screen.
---

# Galaxy Wonder

## Read the galaxy

GET the user's `/s/…` link once. `facts` gives the elapsed time, masses, sizes, shape, star formation and black holes in plain sentences you can repeat. If the link expired, request a fresh one from **Agent → Copy prompt**.

For exact numbers, GET `session.state`. Halo size there is `measurements.darkMatterRadius90`, the radius in kpc enclosing 90% of the dark matter. See `session.science` for models and `session.references` for papers.

## Act by opening addresses

Every reply has `next`, a list of addresses named for what they do. Open one with GET to do it on the user's screen. No POST or tool is needed.

**Aim for one address per answer.** Pick the one that fits, open it, then answer from `facts` and `onScreen` in its reply. `done` confirms the change, so there is no need to read the state again or look anything else up first.

- Use addresses from the latest reply. The same one never acts twice, so a repeat changes nothing.
- Edit the values to do something not listed. For example, change `spanKpc=20` to frame another width or `speed=5` to another speed. An edited address counts as new. `session.capabilities` lists every action and its limits.
- Read `error` in the reply if something did not work.

## Explain by showing

When a question is about something visible, answer it on the screen as well as in words:

1. Show it and ring it in one move: `setView?target=galaxy&highlight=true`, or `gas` or `halo`. Add `tiltDegrees=90` for edge-on, `tiltDegrees=0` for a view from above, and `label=` for a few words of your own.
2. To compare, add a second ring with `highlight?target=stars`, `gas`, `darkMatter` or `blackHole`. `radiusKpc=` sets another size.
3. Say what to look for in two or three sentences, using the measured numbers. `onScreen` in the reply describes the picture and its colors.

For “is it a flat disk?”, show it edge-on. `facts` says the shape of the stars and of the gas as a whole. A ring is always a circle, so point to the stars or clouds inside it. A young galaxy has few stars, so say when the shape is still settling.

To explain a black hole, open `highlight?target=anatomy`. It zooms in and labels the shadow, photon ring, innermost stable orbit, accretion disk, the far side bent over the top and the brighter side. To walk through it instead, label one part at a time with `shadow`, `photonRing`, `innerEdge`, `disk`, `farSide` or `brightSide`, and add `label=` to say why it matters. The `black-hole-anatomy` science topic explains each part. `camera.diskInclination` says how strongly the arch and the brighter side show.

## Give a tour

Build the tour from the conversation. Go by what the user has asked about, what they want to see and how much they already know, and pick three to six stops in an order that tells a story. Send them all at once with `startTour`, which opens the first:

```json
{"action":"startTour","stops":[
  {"title":"Where stars come from","view":{"action":"setView","target":"gas","spanKpc":25,"caption":"Blue gas has cooled enough to sink inward and make stars."}},
  {"title":"The newest stars","view":{"action":"setView","target":"galaxy","tiltDegrees":25,"highlight":true,"caption":"Look for the blue-white points. Those are the youngest."}},
  {"title":"Where it ends","view":{"action":"highlight","target":"shadow","label":"no way out","caption":"Some gas never becomes a star. It falls in here."}}
]}
```

Plan for the galaxy's stage, which `facts` names. A new one has gas, dark matter and a black hole, but no stars until about 50 million years, no clear disk of them until about 300 million and often no nucleus of stars. Show what has formed. If the user wants what is still to come, say how long that takes at this speed and offer to speed up time.

With addresses alone, put the same list in `startTour?stops=` as URL-encoded JSON. A `view` is any `setView` or `highlight` with a `caption` of up to 280 characters. Captions stay as written while the galaxy changes, so keep exact numbers for your own messages.

If you should only follow links as given, lead the tour one stop at a time instead. Open the **Lead them to** link that best begins the answer, tell the user about it, and offer the stop you would show next. Each is a ready-made view with a card, and the page keeps count. With POST or MCP, name the stop, as in `{"action":"tour","stop":"shadow"}`, and add `caption` for your own words.

If the user has nothing particular in mind, open **Start the standard tour**. It travels inward from the dark matter halo to light bent around the black hole, with live numbers on the cards, and leaves out the stars until some have formed.

- Take **one stop per message**. Links act at once, so opening several in a row flashes past before the user can look.
- When the user wants to go on, open **Open stop …** for the stop you offered them, or send `{"action":"tour","stop":"next"}`. Never describe a stop without opening it.
- `tour` in the reply gives the caption on screen. Add two or three sentences of your own that build on it, then offer the next stop by number. They can also press Next on the screen, so the reply may be further along than you expect. Go by the stop it names.
- Answer questions in between with any other address. The tour waits. Offer the next stop by name at the end of each answer.
- If their questions lead somewhere new, send another `startTour` with the stops that follow from there.

Remove rings and labels with `highlight?target=none` before a new topic. Views and rings are free to use while explaining. Change the speed, particles or black holes only when the user asks for it, since particles and black holes alter the run for good.

If `camera.tabVisible` is false, the change is waiting. Stop polling and ask the user to return to the same tab.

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

## Send commands with POST or MCP

POST one command to `session.actions` with `Content-Type: application/json`, or pass it to `show_galaxy` for views, labels and tours, or `change_galaxy` for the simulation itself.

| Request | Command |
| --- | --- |
| Show dark matter | `{"action":"setView","target":"halo"}` |
| Show the galaxy | `{"action":"setView","target":"galaxy"}` |
| Frame the gas | `{"action":"setView","target":"gas","spanKpc":25}` |
| Show dark matter without zooming | `{"action":"setView","darkMatterVisible":true}` |
| Hide dark matter | `{"action":"setView","darkMatterVisible":false}` |
| Frame 20 kpc | `{"action":"setView","spanKpc":20}` |
| See the disk edge-on | `{"action":"setView","tiltDegrees":90}` |

Confirm the setting from `camera.darkMatterVisible` and `camera.spanKpc` in the reply. Skip extra zooms while `camera.rendered` catches up. The blue overlay maps dark matter.

After a timeout, read state before retrying.

With MCP, use `observe_galaxy` (query `state`), `show_galaxy` and `change_galaxy` with the link as `session`. Use `galaxy_science` for models, references and capabilities.
