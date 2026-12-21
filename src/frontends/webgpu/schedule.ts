import { drawBlackHoles, updateMarkers } from './black-holes';
import { moveCamera } from './camera/systems';
import { drawFlashes } from './flashes';
import { adaptExposure, interpolateSprites, render, updateFrame } from './systems';

// The camera and effects advance every frame, even while physics is busy.
export const schedule = [
  updateFrame,
  updateMarkers,
  moveCamera,
  interpolateSprites,
  drawFlashes,
  drawBlackHoles,
  adaptExposure,
  render,
];
