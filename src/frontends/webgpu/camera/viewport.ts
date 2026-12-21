import type { World } from 'koota';
import { WebGPURenderer } from '../traits';
import { farthest, nearest, spanAt, zoomLevel } from './projection';
import { CameraControls, OrbitCamera } from './traits';

export function aspectRatio(world: World) {
  const { canvas } = world.get(WebGPURenderer)!;
  return canvas.width / canvas.height;
}

export function observeCamera(world: World) {
  const { focusId, zoom: zoomTarget } = world.get(CameraControls)!;
  const { orbit, pan } = world.get(OrbitCamera)!;
  const aspect = aspectRatio(world);
  function scale(distance: number) {
    return { distance, zoomLevel: zoomLevel(distance), spanKpc: spanAt(distance, aspect) };
  }
  return {
    focusId,
    ...scale(orbit[0]),
    theta: orbit[1],
    phi: orbit[2],
    darkMatterVisible: world.get(WebGPURenderer)!.layers.darkMatter.visible,
    minSpanKpc: spanAt(nearest, aspect),
    maxSpanKpc: spanAt(farthest, aspect),
    zoomTarget: zoomTarget ? scale(zoomTarget.distance) : null,
    transitioning: !!zoomTarget || pan.elapsed < 1 || (pan.id !== 0 && pan.id !== focusId),
  };
}
