/**
 * node-openxr-inputs' keyboards and mice as the headless panes' PhysicalInputSource:
 * evdev key names become DOM codes (evdevToDomCode), BTN_* names CDP buttons,
 * and the high-resolution wheel detents, positive towards the user. Keys and
 * buttons with no DOM equivalent are dropped, each logged once.
 */
import { EventEmitter } from "node:events";
import type { KeyEvent, MouseButtonEvent, MouseMoveEvent, MouseWheelEvent } from "@kirknock/node-openxr-inputs";
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { PressableButton } from "../input/mouse/MouseController.js";
import type { PhysicalInputSource, PhysicalKeyEvent, PhysicalMouseEvent } from "../input/physical/PhysicalInputSource.js";
import { EVDEV_TO_DOM_CODE } from "./evdevToDomCode.js";

/** The part of node-openxr-inputs' Inputs read here; a test can pass a plain EventEmitter that emits the same events. */
export interface EvdevEventSource {
  on(event: "key", listener: (event: KeyEvent) => void): unknown;
  on(event: "mouse-button", listener: (event: MouseButtonEvent) => void): unknown;
  on(event: "mouse-move", listener: (event: MouseMoveEvent) => void): unknown;
  on(event: "mouse-wheel", listener: (event: MouseWheelEvent) => void): unknown;
  off(event: "key", listener: (event: KeyEvent) => void): unknown;
  off(event: "mouse-button", listener: (event: MouseButtonEvent) => void): unknown;
  off(event: "mouse-move", listener: (event: MouseMoveEvent) => void): unknown;
  off(event: "mouse-wheel", listener: (event: MouseWheelEvent) => void): unknown;
}

/** The mouse's buttons (evdev names) as CDP buttons. */
const BUTTONS = {
  BTN_LEFT: "left",
  BTN_RIGHT: "right",
  BTN_MIDDLE: "middle",
  BTN_SIDE: "back",
  BTN_EXTRA: "forward",
} as const satisfies Record<string, PressableButton>;

/** node-openxr-inputs reports 120 high-resolution units a wheel detent. */
const HI_RES_PER_DETENT = 120;

const log = logger("keys");

export class EvdevInputSource
  extends EventEmitter<{ key: [PhysicalKeyEvent]; mouse: [PhysicalMouseEvent] }>
  implements PhysicalInputSource, Disposable
{
  private readonly unmapped = new Set<string>();

  private readonly onKey = (event: KeyEvent): void => {
    const code = EVDEV_TO_DOM_CODE[event.name];
    if (code === undefined) {
      this.warnOnce(`${event.name} has no DOM code: not sent`);
      return;
    }
    this.emit("key", { code, state: event.state, nativeKeyCode: event.xkbKeycode });
  };

  private readonly onButton = (event: MouseButtonEvent): void => {
    const button = Object.hasOwn(BUTTONS, event.name) ? BUTTONS[event.name as keyof typeof BUTTONS] : undefined;
    if (button === undefined) {
      this.warnOnce(`${event.name} is no page mouse button: not sent`);
      return;
    }
    this.emit("mouse", { type: "button", button, state: event.state });
  };

  private readonly onMove = (event: MouseMoveEvent): void => {
    this.emit("mouse", { type: "move", dx: event.dx, dy: event.dy });
  };

  private readonly onWheel = (event: MouseWheelEvent): void => {
    // evdev's vertical wheel is positive away from the user; DOM's deltaY is positive towards.
    this.emit("mouse", { type: "wheel", dx: event.horizontalHiRes / HI_RES_PER_DETENT, dy: -event.verticalHiRes / HI_RES_PER_DETENT });
  };

  constructor(private readonly devices: EvdevEventSource) {
    super();
    devices.on("key", this.onKey);
    devices.on("mouse-button", this.onButton);
    devices.on("mouse-move", this.onMove);
    devices.on("mouse-wheel", this.onWheel);
  }

  /** Stops listening to the devices; closing them stays with their owner. */
  [Symbol.dispose](): void {
    this.devices.off("key", this.onKey);
    this.devices.off("mouse-button", this.onButton);
    this.devices.off("mouse-move", this.onMove);
    this.devices.off("mouse-wheel", this.onWheel);
    this.removeAllListeners();
  }

  private warnOnce(message: string): void {
    if (this.unmapped.has(message)) return;
    this.unmapped.add(message);
    log.warn(message);
  }
}
