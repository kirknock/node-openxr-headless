import type { Protocol } from "puppeteer";
import type { HeadlessPage } from "../../browser/HeadlessPage.js";
import type { HeadlessPane, PaneControllerButton, PaneControllerButtonState } from "../../pane/HeadlessPane.js";
import type { ModifierMask } from "../modifiers.js";
import type { PhysicalMouseEvent } from "../physical/PhysicalInputSource.js";

type MouseButton = Protocol.Input.MouseButton;

/** The part of a page mouse events are sent through. */
export type MouseTarget = Pick<HeadlessPage, "enqueue" | "dispatchMouseEvent">;
/** The part of a pane the PC's mouse draws its cursor mark on. */
export type CursorView = Pick<HeadlessPane, "imageSize" | "showCursor">;

/** What the controller tells its owner, which decides what that means for the focus. */
export interface MouseHooks {
  /** A laser moved on the page or pressed a button there. */
  activated(): void;
  /** A button went down on the page: the laser's or the PC mouse's. */
  pressed(button: PressableButton): void;
  /** The modifiers a laser's events carry (the PC's keyboard). */
  modifiers(): ModifierMask;
}

/** Page pixels per mouse count (raw counts: no acceleration). */
const MOUSE_SPEED = 1;
/** Page pixels per wheel detent. */
const WHEEL_PIXELS = 100;
/** A second press this soon and this close is a double-click: Chrome only fires dblclick with clickCount 2. */
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PIXELS = 4;

/** CDP's `buttons` bit for each button, in the order a drag picks one. */
const BUTTON_BITS = { left: 1, right: 2, middle: 4, back: 8, forward: 16 } as const satisfies Record<Exclude<MouseButton, "none">, number>;
export type PressableButton = keyof typeof BUTTON_BITS;

/** The controller buttons that click: the trigger is the left button, A and X (one on each hand) the right. B and Y do nothing. */
const CONTROLLER_BUTTONS = { trigger: "left", A: "right", X: "right" } as const satisfies Partial<Record<PaneControllerButton, PressableButton>>;

function controllerMouseButton(button: PaneControllerButton): PressableButton | undefined {
  return Object.hasOwn(CONTROLLER_BUTTONS, button) ? CONTROLLER_BUTTONS[button as keyof typeof CONTROLLER_BUTTONS] : undefined;
}

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);

/**
 * The mouse on one page, through CDP Input.dispatchMouseEvent. The laser and
 * the PC's mouse share one cursor: a laser puts it where it points, the mouse
 * moves it from there. The PC's mouse also shows the cursor mark on the pane.
 */
export class MouseController {
  private x = 0;
  private y = 0;
  /** CDP `buttons` bits held. */
  private buttons = 0;
  private lastPress: { button: PressableButton; time: number; x: number; y: number; count: number } | null = null;
  /** A move is waiting in the page's queue: further moves only update the target. */
  private movePending = false;

  constructor(
    private readonly page: MouseTarget,
    private readonly cursor: CursorView,
    private readonly hooks: MouseHooks,
  ) {}

  /** A laser on the page's pixel. */
  pointTo(x: number, y: number): void {
    this.hooks.activated();
    this.moveTo(x, y, this.hooks.modifiers());
  }

  /** The trigger, A or X: pressed and released are that mouse button's down and up at the pixel (CONTROLLER_BUTTONS). */
  controllerButton(button: PaneControllerButton, state: PaneControllerButtonState, x: number, y: number): void {
    const mouseButton = controllerMouseButton(button);
    if (mouseButton === undefined) return;
    this.hooks.activated();
    const modifiers = this.hooks.modifiers();
    this.moveTo(x, y, modifiers);
    this.press(mouseButton, state === "pressed", modifiers);
  }

  /** The PC's mouse: moves the cursor from where it is, clicks and scrolls there. */
  physical(event: PhysicalMouseEvent, modifiers: ModifierMask): void {
    const { width, height } = this.cursor.imageSize;
    if (width === 0) return; // no frame yet: nowhere to point
    switch (event.type) {
      case "move":
        this.moveTo(clamp(this.x + event.dx * MOUSE_SPEED, width - 1), clamp(this.y + event.dy * MOUSE_SPEED, height - 1), modifiers);
        this.showCursor();
        break;
      case "button":
        this.showCursor();
        this.press(event.button, event.state === "down", modifiers);
        break;
      case "wheel":
        this.wheel(event.dx, event.dy, modifiers);
        break;
      default:
        event satisfies never;
    }
  }

  private showCursor(): void {
    this.cursor.showCursor(Math.round(this.x), Math.round(this.y));
  }

  /** Lasers and mice move faster than Chrome takes moves: at most one waits, going to the latest pixel. */
  private moveTo(x: number, y: number, modifiers: ModifierMask): void {
    this.x = x;
    this.y = y;
    if (this.movePending) return;
    this.movePending = true;
    this.page.enqueue(async () => {
      this.movePending = false;
      await this.page.dispatchMouseEvent({ type: "mouseMoved", x: this.x, y: this.y, modifiers, buttons: this.buttons, button: this.heldButton() });
    }, () => `move at (${this.x}, ${this.y}) failed:`);
  }

  private press(button: PressableButton, down: boolean, modifiers: ModifierMask): void {
    const { x, y } = this;
    let clickCount = 1;
    if (down) {
      const last = this.lastPress;
      const now = performance.now();
      if (last !== null && last.button === button && now - last.time < DOUBLE_CLICK_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_CLICK_PIXELS) {
        clickCount = last.count + 1;
      }
      this.lastPress = { button, time: now, x, y, count: clickCount };
      this.buttons |= BUTTON_BITS[button];
      this.hooks.pressed(button);
    } else {
      if ((this.buttons & BUTTON_BITS[button]) === 0) return; // pressed before this page had the mouse
      clickCount = this.lastPress?.button === button ? this.lastPress.count : 1;
      this.buttons &= ~BUTTON_BITS[button];
    }
    const buttons = this.buttons;
    this.page.enqueue(
      () => this.page.dispatchMouseEvent({ type: down ? "mousePressed" : "mouseReleased", x, y, button, buttons, clickCount, modifiers }),
      () => `${button} ${down ? "down" : "up"} at (${x}, ${y}) failed:`,
    );
  }

  /** Detents, positive right and down. */
  private wheel(dx: number, dy: number, modifiers: ModifierMask): void {
    const { x, y, buttons } = this;
    this.page.enqueue(
      () =>
        this.page.dispatchMouseEvent({
          type: "mouseWheel",
          x,
          y,
          modifiers,
          buttons,
          deltaX: dx * WHEEL_PIXELS,
          deltaY: dy * WHEEL_PIXELS,
        }),
      () => `wheel at (${x}, ${y}) failed:`,
    );
  }

  /** The button a move drags with, if any. */
  private heldButton(): MouseButton {
    for (const [button, bit] of Object.entries(BUTTON_BITS) as Array<[PressableButton, number]>) {
      if (this.buttons & bit) return button;
    }
    return "none";
  }
}
