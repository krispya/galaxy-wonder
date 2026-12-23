# Galaxy Wonder

A galaxy formation simulation using [Koota](https://github.com/pmndrs/koota).

[Run the simulation](https://krispya.github.io/galaxy-wonder/) (requires WebGPU)

## Connect an agent

Open **Agent** (shortcut **3**) and click **ChatGPT**. Send the prepared prompt. It asks ChatGPT to read the live session and its linked skill, report the elapsed time and gas mass, then answer your questions by showing you on screen. Try “Zoom into the black hole and label what I’m looking at.” Choose **Stop sharing** beside **Live access on** to end access for all agents.

**Claude** opens the same prompt. **Gemini** copies it for you to paste. Use **Copy prompt** for another agent or if signing in clears the prompt. **Ask on your phone** creates a QR code for ChatGPT or Claude. **Science** and **References** open model notes and links to the cited papers without starting a session.

### How live access works

The first assistant, copy or phone button starts a session on the [test relay](https://galaxy-wonder-relay-test.galaxy-wonder.workers.dev/capabilities). Later clicks reuse it. If the relay is unavailable, the simulator asks you to try again. Anyone who can reach its galaxy link can view and change the simulation. Use **Copy prompt** to share the same link and instructions with another agent. Requests run in arrival order. No login or pairing code is required.

- With a public relay, online assistants with HTTP or configured MCP tools can use the session URL. Opening the prompt does not install tools. The phone QR code also includes the live URL.
- With a localhost relay, the prompt includes this computer's local URL. An agent on the same computer can use it. ChatGPT online cannot reach it. The phone QR code includes a compact snapshot instead.
- Without a relay, the prompt describes how an agent controlling this tab can use `window.galaxy`. Try `await window.galaxy.query('state')` or pause the clock with `await window.galaxy.execute({ action: 'setSpeed', speed: 0 })`.

Keep the tab open. A session lasts one hour or until you disconnect, reload or lose the connection. **Stop sharing** cancels queued requests. Changes already sent to the simulation may still complete. Starting again creates a new link. Background tabs tick on a timer while connected, but browsers can slow or suspend them.

### Give an assistant the Galaxy Wonder skill

The session link itself replies with everything a chat needs to start: `facts` about the galaxy in plain sentences, `onScreen` describing the picture, and `next`, a list of links to open. It also gives a `session.skill` link to [SKILL.md](public/skills/galaxy-wonder/SKILL.md) for deeper questions. The same guide is available as an MCP resource and on GitHub Pages under `skills/galaxy-wonder/SKILL.md`. The prompt and reply provide guidance directly, so the assistant needs no skill installation. A chat that can only open web addresses can still change the view and the simulation through [action links](#action-links).

Try “Show me the dark matter halo.” The assistant can open the link named “Show the dark matter halo” or send `{"action":"setView","target":"halo"}` once. On a phone, switch back to the **same tab** to watch the camera move. The blue overlay shows projected dark matter mass.

### Try it locally

Use Node.js 24 and pnpm. Run `pnpm install` and `pnpm dev`. Open the Vite URL in a WebGPU browser. The deployed test relay accepts both `127.0.0.1` and `localhost` on ports 5173 (development) and 4173 (preview). No local Worker is needed.

To test entirely on this computer, run `pnpm relay:dev` and `VITE_AGENT_RELAY=http://127.0.0.1:8787 pnpm dev` in separate terminals. For in-tab access alone, run `VITE_AGENT_RELAY=off pnpm dev`.

Replace the example URL with the galaxy link from the prompt to inspect and then pause the simulation.

```sh
galaxy=http://127.0.0.1:8787/s/1234567890abcdef
curl "$galaxy"
curl "$galaxy/actions" -H "Content-Type: application/json" -d '{"action":"setSpeed","speed":0}'
```

### HTTP API

Append live routes to the galaxy link (`/s/{session}`). Public routes start at the relay origin.

| Route | Scope | Result |
| --- | --- | --- |
| `GET` the link itself | Live | Facts, a description of the picture, action links and the routes below |
| `GET /state` | Live | Time, revision, speed, galaxy measurements, black holes and camera |
| `GET /metrics?fields=gasMass,metallicity` | Live | Selected measurements, units and a cursor for subsequent reads |
| `GET /black-holes` | Live | Physical positions, mass, feeding, luminosity and merger history |
| `GET /camera` | Live | Focus, zoom, physical span, destination, dark matter visibility, distance and orbit angles |
| `POST /actions` | Live | State after applying the JSON action, including the new ID for a spawn |
| `GET /do/{step}/{action}` | Live | The same actions and reads as plain links, for chats that cannot POST |
| `GET /capabilities` | Public | Command schemas, units and limits |
| `GET /SKILL.md` | Public | Portable agent instructions and view examples |
| `GET /science`, `GET /science/{topic}` | Public | Equations, model assumptions, interpretation and limitations |
| `GET /references` | Public | Research links, source locations and implementation notes |

The relay handles live HTTP and MCP calls in arrival order for each galaxy. A full queue (32 outstanding calls) returns 429, an ended session 410 and a missing response 504 after 12 seconds including queue time. If an action times out, query state before deciding whether to retry. Spawning twice adds two holes.

```jsonl
{"action":"setSpeed","speed":1}
{"action":"setParticles","gas":30000,"darkMatter":40000}
{"action":"spawnBlackHole","mass":1000000,"offset":[2,0,0],"around":1,"infall":false}
{"action":"focus","id":2}
{"action":"zoomTo","level":0.15}
{"action":"setView","target":"halo"}
{"action":"setView","target":"galaxy"}
{"action":"setView","darkMatterVisible":false}
{"action":"setView","spanKpc":20,"darkMatterVisible":true}
{"action":"setView","target":"galaxy","tiltDegrees":90,"highlight":true}
{"action":"highlight","target":"gas"}
{"action":"highlight","target":"anatomy","id":1}
{"action":"highlight","target":"farSide","label":"Light from behind the hole"}
{"action":"highlight","target":"none"}
```

Send one JSON object per POST. Distances are kpc, masses are solar masses, time is Myr and mass rates are per Myr. The simulator measures galaxy-wide properties on the first physics step at least 0.5 Myr after the previous measurement and after population edits. Revision advances with physics updates and applied agent changes.

### Action links

Many chats can open an address but cannot send a POST or keep a tool connected. Every action therefore has a link too. A request that accepts HTML, as ChatGPT's does, gets a small web page, because ChatGPT only follows links it finds on a page. Others get JSON. Links look like `/do/{step}/setView?target=halo` or `/do/{step}/spawnBlackHole?mass=1000000&offset=3,0,0`. The values follow the same rules as the JSON.

Waiting is mostly the chat reading a page and deciding what to open next, so replies aim for one link per answer:

- `done` says the change is on screen, so the chat need not check.
- `facts` states the time, masses, sizes, shape and black holes in rounded, everyday units.
- `onScreen` describes the picture for assistants that cannot see it.
- `tour` coaches it through a [tour](#tours), one stop per message.
- `next` names a link for each likely question. One link can frame, tilt and ring at once, as in `setView?target=galaxy&tiltDegrees=90&highlight=true`.

Raw numbers are left to `/state` and `/do/{step}/state`. The `step` changes with every reply, so a chat's cache never answers for the galaxy. Opening the same action link again changes nothing and returns the current state. Mistakes come back as status 200 with an `error` and working links, because chats often hide the body of a failed request. An ended session also explains itself this way on the link and its action links, while the other routes return 410.

Since opening a link can change the galaxy, treat these links like the galaxy link itself.

### Tours

Ask the assistant for a tour of whatever you are curious about, such as “show me how stars form” or “explain the black hole to a ten-year-old.” It builds the stops from your conversation. Ask for “a tour” with nothing in mind and it can run the standard one, which travels inward through the dark matter halo, the gas, the stars, the galaxy from the side, the black hole and the light bent around it.

Each stop frames a view, labels it and shows a card. The assistant adds its own words and waits for you to go on. You can also press **Next** and **Back** on the card, and ask questions in between. The tour waits, and the card keeps its buttons.

A new galaxy has no stars until about 50 million years, and they take until about 300 million to settle into a disk. Replies name the galaxy's stage, what is still to come and how long that takes at the current speed. The standard tour and the ready-made stops leave out what has not formed, and a tour that labels missing stars is refused with a reason.

An assistant sends its whole tour once, with up to twelve stops. Each has a title and a `setView` or `highlight` with a caption. Leave out `stops` for the standard tour.

```json
{"action":"startTour","stops":[{"title":"No way out","view":{"action":"highlight","target":"shadow","caption":"Light aimed at this dark circle falls in."}}]}
```

`{"action":"tour","stop":"next"}` moves on. Add `after` with the number of the last stop you talked about, and `next` goes on from there or from wherever the user has got to with the buttons. `back`, `end` and a stop's number work too. `camera.tour` reports the place. Chats that write their own addresses can send `startTour?stops=` with the same list as URL-encoded JSON.

Some chats, like ChatGPT's website, only follow links as given, and others must not put anything from a conversation into an address. They lead a tour one stop at a time instead, picking each from fourteen ready-made ones as you talk. `{"action":"tour","stop":"shadow"}` opens one. The names are `halo`, `gas`, `fallingGas`, `stars`, `newStars`, `above`, `side`, `blackHole`, `disk`, `innerEdge`, `shadow`, `photonRing`, `brightSide` and `arch`.

### Poll selected measurements

Choose one to eight distinct names from `metrics.fields` in `/capabilities`. Each request reads the simulation's existing measurements. For example, to see how star formation, supernovae and hot gas have varied together, fetch the retained history and then ask for new samples.

```js
const fields = ['formationRate', 'supernovaePerMyr', 'hotGasMass', 'metallicity']
const url = new URL(session.metrics)
url.searchParams.set('fields', fields.join(','))
url.searchParams.set('after', '0')
const history = await (await fetch(url)).json()
url.searchParams.set('after', String(history.cursor))
const updates = await (await fetch(url)).json()
```

Omit `after` for the latest reading. The tab keeps 128 samples per run. Each sample has an `id`, its own `elapsed` time in Myr, and an `edited` flag for readings triggered by particle changes or black hole spawns. Several edits can share one timestamp. Use the returned `cursor` for the next poll. Empty `samples` means no new reading. If `truncated` is true, earlier samples have fallen out of history. Missing measurements appear as `null`.

With in-tab access, call `await window.galaxy.query('metrics', { fields, after: 0 })` with the same array. Stellar feedback counts and deposited masses are cumulative. The corresponding rates cover the preceding `durationMyr`. The full state also includes mass-weighted mean gas temperature and stellar age, gas mass at or above one million K, current stellar mass younger than 10 Myr, and combined black hole mass and accretion rate.

### Supernovae and enrichment

Live state includes `stellarFeedback.sinceStart` and `stellarFeedback.recent`. The recent sample spans about 10 simulated Myr and includes its exact endpoints. Both report core-collapse bursts by stellar population, estimated individual core-collapse and Type Ia explosions, and actual masses of gas and metals deposited. Type Ia ejecta are tracked separately within the combined stellar return. `recent.metallicityChangePerMyr` is the net change in the galaxy-wide gas metal mass fraction, and `measurements.gasMetalMass` is the current metal mass in gas.

`camera.flashes` counts active core-collapse bursts and black hole outbursts whose centers project into the rendered frame. See the [`stellar-feedback` science topic](src/agent/science.ts) for how the simulation models those events.

### Showing a scale or component

Use `setView` through HTTP or `show_galaxy`. Setting `darkMatterVisible` alone shows or hides the layer and leaves particle counts, focus and zoom alone. Set `spanKpc` to frame a physical length across the shorter side of the screen at the current focus. For example, 0.001 frames one parsec. Check `camera.minSpanKpc` and `camera.maxSpanKpc` for the current screen.

The optional `target` centers on the primary black hole and frames a diameter with a 25% margin. `halo` shows dark matter. `galaxy` frames the stars, falling back to gas when there is no measurable stellar radius. `gas` frames the gas. Both hide dark matter. Explicit visibility and span override those defaults. This frames the current sample once and leaves the user free to move the camera.

`tiltDegrees` sets the angle from the axis of the initial galaxy disk, from 0 (face-on) to 90 (edge-on). `measurements.stellarThickness` compares the stars' vertical and horizontal spread: about 0.1 for a thin disk and 0.71 for a perfect ball. `gasThickness` does the same for all the gas.

### Labels

Add `highlight` to a `setView` target to ring it in the same move, replacing earlier labels. On its own, `highlight` rings the `stars`, `gas` or `darkMatter` at the radius holding 90% of their mass, or marks a `blackHole`. Give `radiusKpc` or `label` to choose the size or the words. Rings follow the galaxy as it changes.

`anatomy` zooms in on a black hole and labels its `shadow`, `photonRing`, `innerEdge`, `disk`, `farSide` and `brightSide`. Each can also be labeled alone, and naming one after `anatomy` leaves only that label. The camera looks low across the disk, so gravity bends the far side into an arch, and it follows the disk as its axis swings. Dragging takes the camera back. Label positions come from the same light-bending equation as the picture. `none` removes every label.

The state includes `measurements.stellarRadius90`, `gasRadius90` and `darkMatterRadius90`. Each estimates the three-dimensional radius enclosing 90% of that component's current mass about the primary, in kpc. Zero means empty or unresolved. `halfMassRadius` is the stellar half-mass radius. `initialVirialRadius` is the fixed radius used to seed the halo at 200 times the critical density.

Camera commands set `camera.spanKpc`, `distance` and `zoomLevel` immediately. The action response and subsequent reads report the new settings even in a hidden tab. `camera.rendered` gives the same three fields for the displayed frame. Klipp eases focus and zoom over one second of visible time, even with the simulation clock paused. During a zoom, `camera.zoomTarget` also contains the destination. A new command or manual input takes over from the displayed view. Dragging the ruler has a shorter damping time.

When `camera.tabVisible` is false, the renderer waits for the user to return. Confirm the settings from the action response and follow `camera.transitionNote`. To check whether the animation finished, look for `camera.transitioning` to become false and compare `camera.rendered` with the requested framing. Older tabs may report the destination only under `zoomTarget`. If the tab cannot report transitions, the relay returns 409 for camera moves.

### MCP

Register the relay's `/mcp` endpoint as a Streamable HTTP server in an MCP client. For ChatGPT, use the deployed HTTPS endpoint in a workspace that allows custom MCP connections. Chats without MCP can use the [action links](#action-links) instead.

| Tool | Arguments |
| --- | --- |
| `observe_galaxy` | `query` set to `state`, `black-holes` or `camera` |
| `poll_galaxy` | `fields` array of metric names and optional `after` cursor |
| `show_galaxy` | `command` set to one action that moves the camera, labels things or gives a tour |
| `change_galaxy` | `command` set to any action, including speed, particles and black holes |
| `galaxy_science` | Optional `topic`, including `references` or `capabilities` |

Choose the client's no-auth connection option. Pass the galaxy link or its final 16-character ID as `session` on live tools. Science and tool discovery are public.

### Build and deploy

1. Run `pnpm test`, `pnpm test:relay` and `pnpm build`. The relay integration test uses a temporary local Worker with an MCP client and simulated tabs.
2. Run `pnpm exec wrangler login` and `pnpm relay:deploy:test` to update the existing test relay. Its allowed origins include GitHub Pages and the local development and preview ports. To deploy a separate Worker, set `APP_ORIGIN` in [wrangler.jsonc](wrangler.jsonc) to the comma-separated simulator origins without paths, then run `pnpm relay:deploy`.
3. The Pages build uses the [default relay](src/agent/relay.ts) unless you set the GitHub Actions repository variable `VITE_AGENT_RELAY` to another Worker’s HTTPS origin or `off`. Run the Pages workflow to publish frontend changes. Redeploy the Worker when the protocol or science catalog changes.

The Pages build publishes `llms.txt`, `agent/openapi.json`, `agent/capabilities.json`, `agent/science.json` and `agent/references.json` under the site base path. `pnpm catalog` regenerates the JSON from the shared schemas, [curated model notes](src/agent/science.ts) and citations in the source. Implementation notes describe this simulator. Consult the linked papers for the original results.
