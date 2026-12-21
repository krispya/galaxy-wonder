# Galaxy Wonder

A galaxy formation simulation using [Koota](https://github.com/pmndrs/koota).

[Run the simulation](https://krispya.github.io/galaxy-wonder/) (requires WebGPU)

## Connect an agent

Open **Agent** (shortcut **3**) and click **ChatGPT**. Send the prepared prompt. It asks ChatGPT to read the live session and its linked skill, then report the elapsed time and gas mass. While sharing is on, choose **Stop sharing** beside **References** to end access for all agents.

**Claude** opens the same prompt. **Gemini** copies it for you to paste. Use **Copy prompt** for another agent or if signing in clears the prompt. **Ask on your phone** creates a QR code for ChatGPT or Claude. **Science** and **References** open model notes and links to the cited papers without starting a session.

### How live access works

The first assistant, copy or phone button starts a session on the [test relay](https://galaxy-wonder-relay-test.galaxy-wonder.workers.dev/capabilities). Later clicks reuse it. If the relay is unavailable, the simulator asks you to try again. Anyone who can reach its galaxy link can view and change the simulation. Use **Copy prompt** to share the same link and instructions with another agent. Requests run in arrival order. No login or pairing code is required.

- With a public relay, online assistants with HTTP or configured MCP tools can use the session URL. Opening the prompt does not install tools. The phone QR code also includes the live URL.
- With a localhost relay, the prompt includes this computer's local URL. An agent on the same computer can use it. ChatGPT online cannot reach it. The phone QR code includes a compact snapshot instead.
- Without a relay, the prompt describes how an agent controlling this tab can use `window.galaxy`. Try `await window.galaxy.query('state')` or pause the clock with `await window.galaxy.execute({ action: 'setSpeed', speed: 0 })`.

Keep the tab open. A session lasts one hour or until you disconnect, reload or lose the connection. **Stop sharing** cancels queued requests. Changes already sent to the simulation may still complete. Starting again creates a new link. Background tabs tick on a timer while connected, but browsers can slow or suspend them.

### Give an assistant the Galaxy Wonder skill

The first GET of a session link includes a short `viewGuide` with ready-to-send commands and a `session.skill` link to [SKILL.md](public/skills/galaxy-wonder/SKILL.md). The same guide is available as an MCP resource and on GitHub Pages under `skills/galaxy-wonder/SKILL.md`. The prompt and response provide guidance directly, so the assistant needs no skill installation. Changing a view requires HTTP POST access or a connected MCP client.

Try “Show me the dark matter halo.” The assistant can send `{"action":"setView","target":"halo"}` once. On a phone, switch back to the **same tab** to watch the camera move. The blue overlay shows projected dark matter mass.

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
| `GET /state` | Live | Time, revision, speed, galaxy measurements, black holes and camera |
| `GET /metrics?fields=gasMass,metallicity` | Live | Selected measurements, units and a cursor for subsequent reads |
| `GET /black-holes` | Live | Physical positions, mass, feeding, luminosity and merger history |
| `GET /camera` | Live | Focus, zoom, physical span, destination, dark matter visibility, distance and orbit angles |
| `POST /actions` | Live | State after applying the JSON action, including the new ID for a spawn |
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
```

Send one JSON object per POST. Distances are kpc, masses are solar masses, time is Myr and mass rates are per Myr. The simulator measures galaxy-wide properties on the first physics step at least 0.5 Myr after the previous measurement and after population edits. Revision advances with physics updates and applied agent changes.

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

Use `setView` through HTTP or `change_galaxy`. Setting `darkMatterVisible` alone shows or hides the layer and leaves particle counts, focus and zoom alone. Set `spanKpc` to frame a physical length across the shorter side of the screen at the current focus. For example, 0.001 frames one parsec. Check `camera.minSpanKpc` and `camera.maxSpanKpc` for the current screen.

The optional `target` centers on the primary black hole and frames a diameter with a 25% margin. `halo` shows dark matter. `galaxy` frames the stars, falling back to gas when there is no measurable stellar radius. `gas` frames the gas. Both hide dark matter. Explicit visibility and span override those defaults. This frames the current sample once and leaves the user free to move the camera.

The state includes `measurements.stellarRadius90`, `gasRadius90` and `darkMatterRadius90`. Each estimates the three-dimensional radius enclosing 90% of that component's current mass about the primary, in kpc. Zero means empty or unresolved. `halfMassRadius` is the stellar half-mass radius. `initialVirialRadius` is the fixed radius used to seed the halo at 200 times the critical density.

Camera commands set `camera.spanKpc`, `distance` and `zoomLevel` immediately. The action response and subsequent reads report the new settings even in a hidden tab. `camera.rendered` gives the same three fields for the displayed frame. Klipp eases focus and zoom over one second of visible time, even with the simulation clock paused. During a zoom, `camera.zoomTarget` also contains the destination. A new command or manual input takes over from the displayed view. Dragging the ruler has a shorter damping time.

When `camera.tabVisible` is false, the renderer waits for the user to return. Confirm the settings from the action response and follow `camera.transitionNote`. To check whether the animation finished, look for `camera.transitioning` to become false and compare `camera.rendered` with the requested framing. Older tabs may report the destination only under `zoomTarget`. If the tab cannot report transitions, the relay returns 409 for camera moves.

### MCP

Register the relay's `/mcp` endpoint as a Streamable HTTP server in an MCP client. For ChatGPT, use the deployed HTTPS endpoint in a workspace that allows custom MCP connections. A pasted simulator URL alone cannot connect a chat to a running tab.

| Tool | Arguments |
| --- | --- |
| `observe_galaxy` | `query` set to `state`, `black-holes` or `camera` |
| `poll_galaxy` | `fields` array of metric names and optional `after` cursor |
| `change_galaxy` | `command` set to one action object |
| `galaxy_science` | Optional `topic`, including `references` or `capabilities` |

Choose the client's no-auth connection option. Pass the galaxy link or its final 16-character ID as `session` on live tools. Science and tool discovery are public.

### Build and deploy

1. Run `pnpm test`, `pnpm test:relay` and `pnpm build`. The relay integration test uses a temporary local Worker with an MCP client and simulated tabs.
2. Run `pnpm exec wrangler login` and `pnpm relay:deploy:test` to update the existing test relay. Its allowed origins include GitHub Pages and the local development and preview ports. To deploy a separate Worker, set `APP_ORIGIN` in [wrangler.jsonc](wrangler.jsonc) to the comma-separated simulator origins without paths, then run `pnpm relay:deploy`.
3. The Pages build uses the [default relay](src/agent/relay.ts) unless you set the GitHub Actions repository variable `VITE_AGENT_RELAY` to another Worker’s HTTPS origin or `off`. Run the Pages workflow to publish frontend changes. Redeploy the Worker when the protocol or science catalog changes.

The Pages build publishes `llms.txt`, `agent/openapi.json`, `agent/capabilities.json`, `agent/science.json` and `agent/references.json` under the site base path. `pnpm catalog` regenerates the JSON from the shared schemas, [curated model notes](src/agent/science.ts) and citations in the source. Implementation notes describe this simulator. Consult the linked papers for the original results.
