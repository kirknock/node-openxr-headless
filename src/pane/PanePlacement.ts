/**
 * Where to put a pane in front of the user, plain Babylon.js: straight ahead
 * of the camera along its horizontal forward direction, upright and facing
 * the user, wherever they are looking up or down.
 */
import { Axis, Quaternion, Vector3, type Camera } from "@babylonjs/core";

export interface PanePlacement {
  position: Vector3;
  rotation: Quaternion;
}

export interface PanePlacementOptions {
  /** Metres ahead of the user (default 2.2). */
  distance?: number;
  /** Metres to the user's right; negative is left (default 0). */
  offsetX?: number;
  /** Metres above eye level; negative is below (default 0). */
  offsetY?: number;
}

export function placementInFrontOfUser(camera: Camera, options: PanePlacementOptions = {}): PanePlacement {
  const { distance = 2.2, offsetX = 0, offsetY = 0 } = options;
  camera.getViewMatrix(true); // refreshes the camera's world matrix and global position
  const forward = camera.getDirection(Axis.Z);
  forward.y = 0;
  // Looking straight up or down leaves no horizontal direction.
  if (forward.lengthSquared() < 1e-6) forward.copyFrom(Axis.Z);
  forward.normalize();
  const right = Vector3.Cross(Axis.Y, forward);
  const position = camera.globalPosition
    .add(forward.scale(distance))
    .addInPlace(right.scaleInPlace(offsetX))
    .addInPlaceFromFloats(0, offsetY, 0);
  return { position, rotation: Quaternion.RotationYawPitchRoll(Math.atan2(forward.x, forward.z), 0, 0) };
}
