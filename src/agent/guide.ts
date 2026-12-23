import { gasSpanKpc } from './limits';
import type { Command } from './protocol';

// Keep the recipes in the first response so an assistant can act without fetching a schema.
const views = {
  showDarkMatterHalo: { action: 'setView', target: 'halo' },
  showGalaxy: { action: 'setView', target: 'galaxy' },
  frameGas: { action: 'setView', target: 'gas', spanKpc: gasSpanKpc },
  showDarkMatterInPlace: { action: 'setView', darkMatterVisible: true },
  hideDarkMatterInPlace: { action: 'setView', darkMatterVisible: false },
} satisfies Record<string, Extract<Command, { action: 'setView' }>>;

export const haloCommand = JSON.stringify(views.showDarkMatterHalo);

export const viewGuide = {
  send: 'For a requested view, open its address in next. With MCP, pass one example as command to show_galaxy. With HTTP, you can also POST it as application/json to session.actions. Never change particle counts to show or hide a layer.',
  examples: views,
  motion:
    'Camera settings update immediately. camera.rendered follows during animation. A second zoom overrides the preset. If camera.tabVisible is false, stop polling and tell the user to return to the same Galaxy Wonder tab to watch the move.',
};
