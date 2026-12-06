/**
 * A PC keyboard and mouse, as the headless panes see them: keys by their DOM
 * `code` (the physical key, whatever the layout), mouse buttons by CDP's names,
 * motion in raw counts and the wheel in detents. Whatever reads the devices
 * turns its own events into these (hw-inputs/EvdevInputSource does it for node-openxr-inputs).
 * A test can pass a plain EventEmitter that emits them.
 */
import type { PressableButton } from "../mouse/MouseController.js";

export interface PhysicalKeyEvent {
  /** The DOM KeyboardEvent.code: KeyA, ShiftLeft, Numpad7. */
  code: string;
  /** A repeat is the keyboard's own autorepeat of a key still held. */
  state: "down" | "up" | "repeat";
  /** The X11/XKB keycode, if the device gives one: Chrome passes it on as the native key code. */
  nativeKeyCode?: number;
}

export interface PhysicalMouseMove {
  type: "move";
  /** Raw counts, no acceleration; positive is right and down. */
  dx: number;
  dy: number;
}

export interface PhysicalMouseButton {
  type: "button";
  button: PressableButton;
  state: "down" | "up";
}

export interface PhysicalMouseWheel {
  type: "wheel";
  /** Detents, fractions for high-resolution wheels; positive is right and down (towards the user), as DOM wheel deltas. */
  dx: number;
  dy: number;
}

export type PhysicalMouseEvent = PhysicalMouseMove | PhysicalMouseButton | PhysicalMouseWheel;

/** One overload per event, so a typed EventEmitter and a plain one both fit. */
export interface PhysicalInputSource {
  on(event: "key", listener: (event: PhysicalKeyEvent) => void): unknown;
  on(event: "mouse", listener: (event: PhysicalMouseEvent) => void): unknown;
  off(event: "key", listener: (event: PhysicalKeyEvent) => void): unknown;
  off(event: "mouse", listener: (event: PhysicalMouseEvent) => void): unknown;
}
