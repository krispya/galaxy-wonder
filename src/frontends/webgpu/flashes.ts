import { Self, type World } from 'koota';
import { Outbursts } from '../../black-holes/traits';
import { Supernovae } from '../../stars/traits';
import { Pace } from '../../time/traits';
import { addFlash } from './renderer';
import { Flash, WebGPURenderer } from './traits';

/**
 * Starts one flash for each stellar population's core-collapse burst and each black hole outburst
 * in the step. The flashes are spiked points of light. The surrounding hot gas can remain after
 * a flash fades. A black hole heating its surroundings flares brighter and longer.
 */
export function startFlashes(world: World) {
  for (const { x, y, z } of world.get(Supernovae)!) {
    world.spawn(Flash({ position: [x, y, z], color: [3, 3.6, 4], life: 1.2, from: 40, to: 12 }));
  }
  for (const { x, y, z } of world.get(Outbursts)!) {
    world.spawn(
      Flash({ source: 'black-hole', position: [x, y, z], color: [5, 3.6, 2], life: 2, from: 90, to: 24 })
    );
  }
}

/** Age each flash and draw it until its light fades. */
export function drawFlashes(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { seconds } = world.get(Pace)!;
  world.query(Flash, Self).each((flash, entity) => {
    flash.age += seconds;
    const t = flash.age / flash.life;
    if (t >= 1) {
      entity.destroy();
      return;
    }
    // Eases out, so the flash bursts open and then slows
    const grown = 1 - (1 - t) ** 3;
    const { position: at, color: tint } = flash;
    const size = flash.from + (flash.to - flash.from) * grown;
    const fade = (1 - t) ** 2;
    addFlash(renderer, at.$0, at.$1, at.$2, size, tint.$0, tint.$1, tint.$2, fade);
  });
}
