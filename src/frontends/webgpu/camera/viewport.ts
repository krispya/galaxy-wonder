import { R, type World } from 'koota';
import { Flash, WebGPURenderer } from '../traits';
import { farthest, nearest, spanAt, viewPosition, zoomLevel } from './projection';
import { CameraControls, OrbitCamera } from './traits';

export function aspectRatio(world: World) {
  const { canvas } = world.get(WebGPURenderer)!;
  return canvas.width / canvas.height;
}

function observeFlashes(world: World) {
  const camera = world.get(OrbitCamera)!;
  const { projection } = camera;
  const counts = { supernovaBursts: 0, blackHoleOutbursts: 0 };
  // Count active flash centers in the frame before dust, lensing and overlapping light.
  world.query(R(Flash)).each(({ source, position }) => {
    const [x, y, z] = viewPosition(camera, position.$0, position.$1, position.$2);
    const depth = projection[10] * z + projection[14];
    const inFrame =
      depth >= 0 && depth <= -z && Math.abs(projection[0] * x) <= -z && Math.abs(projection[5] * y) <= -z;
    if (!inFrame) return;
    if (source === 'supernova') counts.supernovaBursts++;
    else counts.blackHoleOutbursts++;
  });
  return counts;
}

export function observeCamera(world: World, hidden = false) {
  const { focusId, zoom, placing } = world.get(CameraControls)!;
  const { orbit, pan } = world.get(OrbitCamera)!;
  const transitioning = !!zoom || pan.elapsed < 1 || (pan.id !== 0 && pan.id !== focusId);
  const aspect = aspectRatio(world);
  function scale(distance: number) {
    return { distance, zoomLevel: zoomLevel(distance), spanKpc: spanAt(distance, aspect) };
  }
  // A command commits its framing immediately. Only Klipp advances the displayed scale.
  const rendered = scale(orbit[0]);
  const zoomTarget = zoom ? scale(zoom.distance) : null;
  return {
    focusId,
    ...(zoomTarget ?? rendered),
    rendered,
    theta: orbit[1],
    phi: orbit[2],
    darkMatterVisible: world.get(WebGPURenderer)!.layers.darkMatter.visible,
    minSpanKpc: spanAt(nearest, aspect),
    maxSpanKpc: spanAt(farthest, aspect),
    zoomTarget,
    transitioning,
    tabVisible: !hidden,
    flashes: hidden ? null : observeFlashes(world),
    // The relay can still answer while the render loop is suspended.
    transitionNote: !transitioning
      ? undefined
      : hidden
        ? 'View set. The animation waits for the tab to be visible. Ask the user to switch back to the same Galaxy Wonder tab. No polling or extra zoom needed.'
        : placing
          ? 'Camera motion is paused while the user places a black hole. Let them finish.'
          : 'View set. The animation takes about one second of visible time. No extra zoom needed.',
  };
}
