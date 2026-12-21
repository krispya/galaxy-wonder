import { createActions, getEntityId, Not, Self, type World } from 'koota';
import { Position } from '../../bodies/traits';
import { Sprite, WebGPURenderer } from './traits';

/** New samples need stable keys before the next snapshot, even when time is paused. */
export function attachSprites(world: World) {
  const added = world.query(Position, Not(Sprite));
  if (!added.length) return;
  added.select(Self).each((entity) => {
    entity.add(Sprite({ key: getEntityId(entity) }));
  });
}

export const spriteActions = createActions((world) => ({
  attach: () => attachSprites(world),

  setDarkMatter: (visible: boolean) => {
    world.get(WebGPURenderer)!.layers.darkMatter.visible = visible;
  },
}));
