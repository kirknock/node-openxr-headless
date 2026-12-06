/**
 * Connects a HeadlessPane to the controllers' trigger and A, B, X and Y buttons, plain
 * Babylon.js. A press reaches the pane only when that controller's laser is
 * on the pane's image: not on its bar or handles, the gray around the image,
 * or another pane. The release goes to the pane that got the press, even if
 * the laser has moved off, so a pane never sees a button go down and stay
 * down. Each event carries the image pixel the laser is on; a release off the
 * image gets the nearest edge pixel, or the press's pixel if the laser no
 * longer points at the image's plane. Call once per pane.
 *
 * In a frame without a press or release, a laser on the image that has reached
 * another pixel goes to the pane's handleControllerPointer, whether or not a
 * button is held.
 *
 * The thumbstick with the laser on the pane's grab bar moves the pane closer
 * or farther for as long as it is held down or up, along the laser line the
 * push began on, and makes it smaller or bigger one step per push left or
 * right, by the shared CommonPaneInteractions. Such a push is hidden from
 * the observers after this one, Babylon's teleportation among them, so it
 * does not also teleport, step back or turn; a push elsewhere reaches them
 * as usual.
 *
 * Needs enablePointerSelectionOnAllControllers: with one active laser, the
 * feature keeps reporting the last mesh for the inactive controller.
 */
import { Ray, Vector3, type WebXRControllerPointerSelection, type WebXRInput, type WebXRInputSource } from "@babylonjs/core";
import type { CommonPaneInteractions, ThumbstickMove } from "./CommonPaneInteractions.js";
import type { HeadlessPane, PaneControllerButton, PanePixel } from "./HeadlessPane.js";

const BUTTONS: ReadonlyArray<[componentId: string, button: PaneControllerButton]> = [
  ["xr-standard-trigger", "trigger"],
  ["a-button", "A"],
  ["b-button", "B"],
  ["x-button", "X"],
  ["y-button", "Y"],
];

export interface PaneControllerInputSource {
  input: WebXRInput;
  pointerSelection: WebXRControllerPointerSelection;
}

/**
 * Starts delivering button changes and laser movement to the pane, and the
 * thumbstick's steps; disposing the result stops it. Disposing the pane stops
 * it too.
 */
export function connectPaneControllerInput(xr: PaneControllerInputSource, pane: HeadlessPane, interactions: CommonPaneInteractions): Disposable {
  const connection = new DisposableStack();
  const ray = new Ray(Vector3.Zero(), Vector3.Forward());
  const buttonChanged = new WeakSet<WebXRInputSource>();
  const pointerPixels = new WeakMap<WebXRInputSource, PanePixel>();
  /** Held moves, advanced every frame until the stick leaves their direction. */
  const moves = new Map<WebXRInputSource, { move: ThumbstickMove; startedAt: number }>();
  const advance = (held: { move: ThumbstickMove; startedAt: number }): void =>
    interactions.continueMove(pane, held.move, (performance.now() - held.startedAt) / 1000);

  const watch = (controller: WebXRInputSource): void => {
    const onReady = (): void => {
      for (const [componentId, button] of BUTTONS) {
        const component = controller.motionController?.getComponent(componentId);
        if (component === undefined) continue;
        let pressPixel: PanePixel | null = null;
        const observer = component.onButtonStateChangedObservable.add(() => {
          const change = component.changes.pressed;
          if (change === undefined) return;
          buttonChanged.add(controller);
          controller.getWorldPointerRayToRef(ray);
          if (change.current) {
            pressPixel = xr.pointerSelection.getMeshUnderPointer(controller.uniqueId) === pane.imageMesh ? pane.imagePixelFromRay(ray) : null;
            if (pressPixel !== null) pane.handleControllerButton(button, "pressed", pressPixel.x, pressPixel.y);
          } else if (pressPixel !== null) {
            const { x, y } = pane.imagePixelFromRay(ray) ?? pressPixel;
            pressPixel = null;
            pane.handleControllerButton(button, "released", x, y);
          }
        });
        connection.defer(() => component.onButtonStateChangedObservable.remove(observer));
      }
      watchThumbstick(controller);
    };
    if (controller.motionController !== undefined) {
      onReady();
    } else {
      const observer = controller.onMotionControllerInitObservable.addOnce(onReady);
      connection.defer(() => controller.onMotionControllerInitObservable.remove(observer));
    }
  };

  /**
   * "acted" pushes went to this pane and are hidden from later observers
   * until the stick is centred; "ignored" ones began off the bar and stay
   * with the others even if the laser moves onto it. A push down or up keeps
   * moving the pane until the stick leaves that direction; one left or right
   * makes one step. The centring event itself reaches everyone, so every
   * pane's connection sees the push end; teleportation ignores it, as it
   * never saw the push begin.
   */
  const watchThumbstick = (controller: WebXRInputSource): void => {
    const thumbstick = controller.motionController?.getComponentOfType("thumbstick");
    if (thumbstick === undefined || thumbstick === null) return;
    let push: "idle" | "acted" | "ignored" = "idle";
    const endMove = (): void => {
      const held = moves.get(controller);
      if (held === undefined) return;
      advance(held);
      moves.delete(controller);
    };
    const observer = thumbstick.onAxisValueChangedObservable.add(
      (axes, eventState) => {
        if (push !== "idle") {
          const held = moves.get(controller);
          if (held !== undefined && interactions.direction(axes) !== held.move.direction) endMove();
          if (interactions.isCentred(axes)) push = "idle";
          else if (push === "acted") eventState.skipNextObservers = true;
          return;
        }
        const direction = interactions.direction(axes);
        if (direction === null) return;
        if (!pane.isMoveBar(xr.pointerSelection.getMeshUnderPointer(controller.uniqueId))) {
          push = "ignored";
          return;
        }
        controller.getWorldPointerRayToRef(ray);
        const hit = pane.barHitFromRay(ray);
        if (hit === null) return;
        if (direction === "left" || direction === "right") {
          interactions.resize(pane, direction);
        } else {
          moves.set(controller, { move: interactions.startMove(pane, direction, ray.origin, hit), startedAt: performance.now() });
        }
        push = "acted";
        eventState.skipNextObservers = true;
      },
      -1,
      true, // first, so teleportation never sees a push that went to the pane
    );
    connection.defer(() => {
      thumbstick.onAxisValueChangedObservable.remove(observer);
      moves.delete(controller);
    });
  };

  // The controllers may already be there when a pane connects.
  for (const controller of xr.input.controllers) watch(controller);
  const added = xr.input.onControllerAddedObservable.add(watch);
  connection.defer(() => xr.input.onControllerAddedObservable.remove(added));

  const frames = xr.input.xrSessionManager.onXRFrameObservable.add(() => {
    for (const held of moves.values()) advance(held);
    for (const controller of xr.input.controllers) {
      if (buttonChanged.delete(controller)) continue;
      if (xr.pointerSelection.getMeshUnderPointer(controller.uniqueId) !== pane.imageMesh) {
        pointerPixels.delete(controller);
        continue;
      }
      controller.getWorldPointerRayToRef(ray);
      const pixel = pane.imagePixelFromRay(ray);
      if (pixel === null) continue;
      const last = pointerPixels.get(controller);
      if (last?.x === pixel.x && last.y === pixel.y) continue;
      pointerPixels.set(controller, pixel);
      pane.handleControllerPointer(pixel.x, pixel.y);
    }
  });
  connection.defer(() => xr.input.xrSessionManager.onXRFrameObservable.remove(frames));

  const disposed = pane.imageMesh.onDisposeObservable.addOnce(() => connection.dispose());
  connection.defer(() => pane.imageMesh.onDisposeObservable.remove(disposed));
  return connection;
}
