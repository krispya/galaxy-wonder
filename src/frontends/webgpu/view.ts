import type { Command, Result } from '../../agent/protocol';
import type { SpawnBlackHole } from '../../black-holes/actions';
import type { ParticleCounts } from '../../cosmos/actions';
import { timeActions } from '../../time/actions';
import { Pace } from '../../time/traits';
import { createWorld } from '../../world';
import { spriteActions } from './actions';
import { cameraActions } from './camera/actions';
import type { CameraInput } from './camera/controls';
import { placementOffset } from './camera/projection';
import { CameraControls, OrbitCamera } from './camera/traits';
import { observeCamera } from './camera/viewport';
import { highlight, ringView } from './highlights';
import { formatReadout, type Readout } from './readout';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import type { FrameRequest, FrameResponse } from './simulation-worker';
import { present } from './systems';
import { narrate, startTour, visit } from './tour';
import { Caption, Highlights, Playback, WebGPURenderer } from './traits';

type AgentInput = { type: 'agent'; command: Command; port: MessagePort; deadline: number };
type Input =
  | AgentInput
  | CameraInput
  | { type: 'agentActive'; active: boolean }
  | { type: 'resize'; width: number; height: number; ratio: number }
  | { type: 'visibility'; hidden: boolean }
  | { type: 'speed'; speed: number }
  | { type: 'particles'; counts: ParticleCounts; edit: number }
  | { type: 'spawn'; x: number; y: number; mass: number; infall: boolean }
  | { type: 'darkMatter'; visible: boolean }
  | { type: 'tour'; stop: number | 'next' | 'back' | 'end' };

export type SendInput = (input: Input) => void;

/** The rendering world owns the GPU and exchanges a single upload buffer with the simulation. */
export async function startView(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  report: (data: Readout) => void
): Promise<SendInput> {
  const renderer = await createRenderer(canvas);
  renderer.layers.darkMatter.visible = false;
  const world = createWorld();
  world.add(WebGPURenderer(renderer), CameraControls, OrbitCamera, Playback, Highlights, Caption);
  const camera = cameraActions(world);
  const simulation = new Worker(new URL('./simulation-worker.ts', import.meta.url), {
    type: 'module',
  });
  let hidden = false;
  let active = false;
  let waiting: AgentInput | undefined;
  let sent: AgentInput | undefined;
  let background: ReturnType<typeof setInterval> | undefined;

  function replyTo(input: AgentInput, result: Result) {
    input.port.postMessage(result);
    input.port.close();
  }

  function updateBackground() {
    clearInterval(background);
    // Hidden tabs stop scheduling animation frames. Only opted-in sessions keep ticking.
    if (hidden && active) background = setInterval(requestSnapshot, 100);
  }
  let spawns: SpawnBlackHole[] | undefined;
  let counts: ParticleCounts | undefined;
  // The single transfer buffer allows one request in flight while newer edits accumulate.
  let requestedEdit = 0;
  let sentEdit = 0;
  let appliedEdit = 0;
  let data: Float32Array<ArrayBuffer> | undefined = new Float32Array(0);
  let lastReadout: Readout | undefined;
  let height = canvas.height;
  let changed = false;
  let initialized = false;

  function requestSnapshot() {
    if (!data || (hidden && !active)) return;
    if (waiting && Date.now() > waiting.deadline) {
      replyTo(waiting, { error: 'Request expired.' });
      waiting = undefined;
    }
    sent = waiting;
    waiting = undefined;
    const command = sent?.command;
    if (sent && typeof command === 'object' && 'action' in command) {
      if (command.action === 'setSpeed') timeActions(world).setSpeed(command.speed);
      if (command.action === 'zoomTo') camera.zoomTo(command.level);
      if (command.action === 'setView') {
        const error =
          camera.setView(command) ?? (command.highlight ? ringView(world, command) : undefined);
        if (error) {
          replyTo(sent, { error });
          sent = undefined;
        }
      }
    }
    const request: FrameRequest = {
      command: sent?.command,
      now: performance.now(),
      data,
      speed: world.get(Pace)!.speed,
      visible: renderer.layers.darkMatter.visible,
      counts,
      spawns,
    };
    simulation.postMessage(request, [data.buffer]);
    sentEdit = requestedEdit;
    counts = undefined;
    spawns = undefined;
    data = undefined;
  }

  simulation.onmessage = ({ data: reply }: MessageEvent<FrameResponse>) => {
    if (reply.frame) {
      present(world, reply.frame);
      initialized = true;
    }
    world.set(Pace, { rate: reply.rate });
    data = reply.data;
    appliedEdit = sentEdit;
    if (sent) {
      const { command } = sent;
      const state = reply.observation;
      if (reply.metrics) replyTo(sent, reply.metrics);
      else if (!state) replyTo(sent, { error: reply.error ?? 'No observation.' });
      else {
        // The simulation has now confirmed that the black hole exists.
        const action = typeof command === 'object' && 'action' in command ? command : undefined;
        if (action?.action === 'focus') camera.focus(action.id);
        let error: string | undefined;
        if (action?.action === 'highlight') error = highlight(world, action);
        if (action?.action === 'startTour') error = startTour(world, action);
        if (action?.action === 'tour') error = visit(world, action);
        if (action?.action === 'setView' || action?.action === 'highlight') {
          if (!error) narrate(world, action.caption);
        } else if (action?.action === 'focus' || action?.action === 'zoomTo') narrate(world);
        const view = observeCamera(world, hidden);
        const stamp = { elapsed: state.elapsed, revision: state.revision };
        const result =
          command === 'camera'
            ? { ...stamp, camera: view }
            : command === 'black-holes'
              ? { ...stamp, blackHoles: state.blackHoles }
              : { ...state, camera: view, spawned: reply.spawned };
        replyTo(sent, error ? { error } : { data: result });
      }
      sent = undefined;
    }
    // When physics is behind, return the buffer as soon as the upload finishes.
    if (waiting || (reply.behind && !hidden)) requestSnapshot();
    changed = true;
  };

  function frame(now: number) {
    if (!hidden) {
      const orbit = world.get(OrbitCamera)!.orbit;
      const distance = orbit[0];
      for (const system of schedule) system(world, now);
      requestSnapshot();
      // A resize can arrive before the simulation's first measurements.
      if (
        initialized &&
        (changed ||
          distance !== orbit[0] ||
          lastReadout?.markers.length ||
          lastReadout?.highlights.length)
      ) {
        const next = formatReadout(world, height, appliedEdit);
        if (
          next.markers.length ||
          next.highlights.length ||
          next.highlights.length !== lastReadout?.highlights.length ||
          next.caption !== lastReadout?.caption ||
          next.text !== lastReadout?.text ||
          next.speed !== lastReadout.speed ||
          next.darkMatterVisible !== lastReadout.darkMatterVisible ||
          next.scale.zoom !== lastReadout.scale.zoom ||
          next.scale.label !== lastReadout.scale.label ||
          next.edit !== lastReadout.edit
        ) {
          report(next);
          lastReadout = next;
        }
        changed = false;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return (input) => {
    switch (input.type) {
      case 'agentActive':
        active = input.active;
        if (!active && waiting) {
          replyTo(waiting, { error: 'Disconnected.' });
          waiting = undefined;
        }
        updateBackground();
        break;
      case 'agent':
        if (!active || waiting || sent) {
          replyTo(input, { error: active ? 'Simulation busy.' : 'Disconnected.' });
          break;
        }
        waiting = input;
        requestSnapshot();
        break;
      case 'resize': {
        const { width } = input;
        height = input.height;
        changed = true;
        // Fit the drawing buffer within 1080p in either orientation.
        const ratio = Math.min(
          input.ratio,
          1920 / Math.max(width, height),
          1080 / Math.min(width, height)
        );
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        // Keep each dither block at least two render pixels wide, even on a 4K display.
        renderer.cssWidth = Math.min(width, canvas.width);
        renderer.cssHeight = Math.min(height, canvas.height);
        break;
      }
      case 'tour':
        visit(world, { action: 'tour', stop: input.stop });
        changed = true;
        break;
      case 'visibility':
        hidden = input.hidden;
        updateBackground();
        break;
      case 'turn':
        camera.turn(input.theta, input.phi);
        break;
      case 'scrubZoom':
      case 'zoomTo':
        camera[input.type](input.level);
        changed = true;
        break;
      case 'zoom':
        camera.zoom(input.amount);
        break;
      case 'zoomDirection':
        camera.setZoomDirection(input.direction);
        break;
      case 'speed':
        timeActions(world).setSpeed(input.speed);
        break;
      case 'particles':
        counts = { ...counts, ...input.counts };
        requestedEdit = input.edit;
        break;
      case 'placing':
        camera.setPlacing(input.active);
        break;
      case 'spawn': {
        (spawns ??= []).push({
          mass: input.mass,
          infall: input.infall,
          around: world.get(CameraControls)!.focusId,
          offset: placementOffset(world.get(OrbitCamera)!, input.x, input.y),
        });
        break;
      }
      case 'focus':
        camera.focus(input.id);
        changed = true;
        break;
      case 'cycleFocus':
        camera.cycleFocus(input.direction);
        changed = true;
        break;
      case 'darkMatter':
        spriteActions(world).setDarkMatter(input.visible);
        changed = true;
        break;
    }
  };
}
