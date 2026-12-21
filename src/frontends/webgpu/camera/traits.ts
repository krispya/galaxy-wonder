import { trait } from 'koota';
import { createCamera } from './rig';

export type ZoomRequest = { distance: number; scrubbing: boolean };

/** Commands write only requests. The Klipp axes and the pose belong to the frame system. */
function createControls() {
  return {
    focusId: 1,
    placing: false,
    theta: 0,
    phi: 0,
    wheel: 0,
    zooming: 0,
    zoom: undefined as ZoomRequest | undefined,
  };
}

export const CameraControls = trait(createControls);
export type CameraControls = ReturnType<typeof createControls>;

// Each rendering world gets its own Klipp rig, target and projection matrices.
export const OrbitCamera = trait(createCamera);
