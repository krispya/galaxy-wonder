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
    /** Degrees from the pole of the initial disk. */
    tilt: undefined as number | undefined,
    /** Degrees around that pole. */
    heading: undefined as number | undefined,
    /** Follow the focused black hole's disk at this angle from its axis, while parts are labeled. */
    facing: undefined as number | undefined,
    /** Hold the slow orbit so labels stay with what they point at. */
    steady: false,
  };
}

export const CameraControls = trait(createControls);
export type CameraControls = ReturnType<typeof createControls>;

// Each rendering world gets its own Klipp rig, target and projection matrices.
export const OrbitCamera = trait(createCamera);
