/**
 * How the thumbstick adjusts a pane while a controller's laser is on its grab bar:
 *
 *   down   the pane comes closer to the controller, by thumbDownPercentile of its
 *          distance every thumbStepSeconds, for as long as the stick is held down
 *   up     the pane goes farther away the same way, by thumbUpPercentile
 *   left   the pane gets smaller (scaleDown), one step per push
 *   right  the pane gets bigger (scaleUp), one step per push
 *
 * A held move follows the laser line the push began on: the point where the
 * laser hit the bar slides along that line, whatever the laser or the
 * controller does meanwhile. It stops at minDistance and maxDistance. A
 * resize keeps the bar where it is, so the laser stays on it. The stick must
 * come back near the centre before the next push (connectPaneControllerInput).
 * The application makes one instance and passes it to every pane's
 * connection, so all panes share the settings.
 */
import type { Vector3 } from "@babylonjs/core";
import type { HeadlessPane } from "./HeadlessPane.js";

export type ThumbstickDirection = "up" | "down" | "left" | "right";

/** A held push down or up: the laser line it began on, and where the pane was then. */
export interface ThumbstickMove {
  readonly direction: "up" | "down";
  /** The laser's origin when the push began. */
  readonly controller: Vector3;
  /** Where the laser hit the bar when the push began. */
  readonly hit: Vector3;
  readonly panePosition: Vector3;
}

export interface PaneInteractionSettings {
  /** Thumbstick held down: the pane comes this fraction of its distance closer every thumbStepSeconds (default 0.1). */
  thumbDownPercentile: number;
  /** Thumbstick held up: the pane goes this fraction of its distance farther away every thumbStepSeconds (default 0.05). */
  thumbUpPercentile: number;
  /** The time over which a held push moves the pane by one percentile; the motion is smooth in between (default 0.2). */
  thumbStepSeconds: number;
  /** Thumbstick left: the pane shrinks by this fraction (default 0.1). */
  scaleDown: number;
  /** Thumbstick right: the pane grows by this fraction (default 0.05). */
  scaleUp: number;
  /** How far the stick must go, 0..1, to count as a push (default 0.7, as Babylon's teleportation). */
  thumbstickThreshold: number;
  /** The point of the bar under the laser never comes closer to the controller than this, in metres (default 0.3). */
  minDistance: number;
  /** Nor goes farther than this, in metres (default 10). */
  maxDistance: number;
}

export class CommonPaneInteractions implements PaneInteractionSettings {
  thumbDownPercentile = 0.1;
  thumbUpPercentile = 0.05;
  thumbStepSeconds = 0.2;
  scaleDown = 0.1;
  scaleUp = 0.05;
  thumbstickThreshold = 0.7;
  minDistance = 0.3;
  maxDistance = 10;

  constructor(settings: Partial<PaneInteractionSettings> = {}) {
    Object.assign(this, settings);
  }

  /** The push the stick's axes make (the dominant axis past the threshold), or null. WebXR's y is negative pushed up. */
  direction({ x, y }: { x: number; y: number }): ThumbstickDirection | null {
    if (Math.max(Math.abs(x), Math.abs(y)) < this.thumbstickThreshold) return null;
    if (Math.abs(y) >= Math.abs(x)) return y < 0 ? "up" : "down";
    return x < 0 ? "left" : "right";
  }

  /** Whether the stick is back near the centre (under half the threshold), so the next push may act. */
  isCentred({ x, y }: { x: number; y: number }): boolean {
    return Math.hypot(x, y) < this.thumbstickThreshold / 2;
  }

  /** One step of a push left or right: the pane gets smaller or bigger, its bar staying put. */
  resize(pane: HeadlessPane, direction: "left" | "right"): void {
    pane.scaleKeepingBar(direction === "left" ? 1 - this.scaleDown : 1 + this.scaleUp);
  }

  /** Begins a held move: controller is the laser's origin, hit where the laser meets the pane's bar. */
  startMove(pane: HeadlessPane, direction: "up" | "down", controller: Vector3, hit: Vector3): ThumbstickMove {
    return { direction, controller: controller.clone(), hit: hit.clone(), panePosition: pane.position };
  }

  /**
   * Places the pane for a move held this long: the hit point on the move's
   * laser line, its distance from the controller scaled by the percentile
   * once per thumbStepSeconds, within minDistance and maxDistance (a pane
   * already past a limit stays where it is).
   */
  continueMove(pane: HeadlessPane, move: ThumbstickMove, heldSeconds: number): void {
    const offset = move.hit.subtract(move.controller);
    const distance = offset.length();
    if (distance < 1e-6) return;
    const rate = move.direction === "down" ? 1 - this.thumbDownPercentile : 1 + this.thumbUpPercentile;
    const scaled = distance * rate ** (Math.max(heldSeconds, 0) / this.thumbStepSeconds);
    const target =
      move.direction === "down"
        ? Math.max(scaled, Math.min(this.minDistance, distance))
        : Math.min(scaled, Math.max(this.maxDistance, distance));
    pane.setPosition(move.panePosition.add(offset.scaleInPlace(target / distance - 1)));
  }
}
