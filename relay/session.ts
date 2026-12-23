import { DurableObject } from 'cloudflare:workers';
import type { Command } from '../src/agent/protocol';

type Outcome = { status: number; body: object };

export function failure(status: number, error: string): Outcome {
  return { status, body: { error } };
}

export class GalaxySession extends DurableObject {
  // All clients share this queue. Only send a command once the tab has replied
  // to its predecessor. The socket attachment survives hibernation between calls.
  private tail = Promise.resolve();
  private queued = 0;
  private smoothCamera?: boolean;
  private pending?: { id: string; finish: (result: Outcome) => void };

  async fetch() {
    if (this.ctx.getWebSockets().length) return new Response(null, { status: 409 });
    const pair = new WebSocketPair();
    const socket = pair[1];
    const expires = Date.now() + 3600_000;
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ expires });
    await this.ctx.storage.setAlarm(expires);
    socket.send(JSON.stringify({ session: this.ctx.id.name, expires, now: Date.now() }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Pass a command to the tab. One that came from an address carries its number, and runs once. */
  async invoke(command: Command, step?: string): Promise<Outcome> {
    const [socket] = this.ctx.getWebSockets();
    if (!socket || socket.readyState !== WebSocket.OPEN)
      return failure(410, 'Session ended. Reconnect in Galaxy Wonder.');
    const { expires } = socket.deserializeAttachment() as { expires: number };
    if (Date.now() >= expires) return failure(410, 'Session expired.');
    if (this.queued >= 32) return failure(429, 'The galaxy queue is full. Try again shortly.');

    // Include waiting time in the deadline so a paused tab cannot collect old edits.
    const deadline = Math.min(expires, Date.now() + 12000);
    this.queued++;
    const previous = this.tail;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.tail = promise;
    try {
      await previous;
      if (socket.readyState !== WebSocket.OPEN) return failure(410, 'Simulation disconnected.');
      if (Date.now() >= deadline) return failure(504, 'Request expired before delivery.');
      // Tabs can outlive a deployment. Check the renderer itself before sending
      // a move to a client that might still apply absolute zooms instantly.
      if (
        typeof command === 'object' &&
        'action' in command &&
        (command.action === 'zoomTo' ||
          command.action === 'focus' ||
          (command.action === 'setView' && (command.target || command.spanKpc !== undefined)))
      ) {
        if (this.smoothCamera === undefined) {
          const probe = await this.forward(socket, 'camera', deadline);
          if (probe.status !== 200) return probe;
          if (Date.now() >= deadline)
            return failure(504, 'Camera request expired before delivery.');
        }
        if (!this.smoothCamera)
          return failure(
            409,
            'This tab has an older camera. Open Galaxy Wonder in a new tab and share its link for smooth moves. The current galaxy is unchanged.'
          );
      }
      if (step === undefined || typeof command === 'string' || !('action' in command))
        return await this.forward(socket, command, deadline);
      // A chat may fetch an address again on a retry or to preview a link. Remember it in
      // storage, since this object can be evicted between calls while the tab stays open.
      // A tour can be longer than a key may be, so store its digest.
      const text = new TextEncoder().encode(JSON.stringify(command));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', text));
      const key = step + ' ' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (await this.ctx.storage.get(key)) {
        const { status, body } = await this.forward(socket, 'state', deadline);
        return {
          status,
          body: { note: 'Already done. Nothing changed. Use a fresh address to do it again.', ...body },
        };
      }
      const outcome = await this.forward(socket, command, deadline);
      // Without a reply the change may still have happened, so do not risk it twice.
      if (outcome.status === 200 || outcome.status === 504) await this.ctx.storage.put(key, true);
      return outcome;
    } finally {
      this.queued--;
      resolve();
    }
  }

  private forward(socket: WebSocket, command: Command, deadline: number): Promise<Outcome> {
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(
        () =>
          this.pending?.finish(
            failure(504, 'No reply from the tab. Check state before repeating any changes.')
          ),
        deadline - Date.now()
      );
      this.pending = {
        id,
        finish: (result) => {
          clearTimeout(timer);
          this.pending = undefined;
          resolve(result);
        },
      };
      try {
        socket.send(JSON.stringify({ id, command, deadline }));
      } catch {
        this.disconnected();
      }
    });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string' || message.length > 131072) {
      socket.close(1009, 'Invalid reply');
      return this.disconnected();
    }
    if (!this.pending) return;
    try {
      const { id, data, error } = JSON.parse(message);
      if (id !== this.pending.id) return;
      if (typeof error === 'string') this.pending.finish(failure(422, error));
      else if (data && typeof data === 'object') {
        if (data.camera) this.smoothCamera = typeof data.camera.transitioning === 'boolean';
        this.pending.finish({ status: 200, body: data });
      } else this.pending.finish(failure(502, 'Invalid reply.'));
    } catch {
      this.pending.finish(failure(502, 'Invalid reply.'));
    }
  }

  private disconnected() {
    this.pending?.finish(failure(410, 'Simulation disconnected.'));
  }

  async webSocketClose(socket: WebSocket) {
    socket.close();
    this.disconnected();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  webSocketError() {
    this.disconnected();
  }

  alarm() {
    this.disconnected();
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, 'Session expired');
  }
}
