---
name: galaxy-wonder
description: Reads measurements and changes views for shared Galaxy Wonder sessions. Handles session links and follow-ups like “How big is my halo?” or “Show me dark matter.”
---

# Galaxy Wonder

## Read the galaxy

GET the user's `/s/…` link. Confirm with `elapsed` (Myr) and `measurements.gasMass` (solar masses). Reuse the link. If it expired, request a fresh link from **Agent → Copy prompt**.

Answer questions without making changes. For halo size, report `measurements.darkMatterRadius90`, the radius in kpc enclosing 90% of the dark matter. See `session.science` for models and `session.references` for papers.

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
