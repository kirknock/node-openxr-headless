/**
 * Sends a PC keyboard and mouse (a PhysicalInputSource, such as hw-inputs/' EvdevInputSource,
 * which adapts node-openxr-inputs) to the pages of one headless browser:
 *
 *   key    -> focus.keyboard (a trigger press or left click on a page that takes keyboard input),
 *             and every page in focus.keyObservers (the virtual keyboard page), focused or not
 *   mouse  -> focus.pointer (the page a laser last moved on or clicked)
 *
 * A release goes to the page that got its press, even if the focus or the
 * pointer target has moved since, so no page keeps a button down. The
 * keyboard's modifiers are kept in focus.modifiers for every page's mouse
 * events (Ctrl+click).
 *
 * While disabled (setEnabled(false): the keyboard and mouse belong to other
 * programs) presses, repeats, motion and the wheel reach no page; a release
 * of a button pressed before still reaches its page, and disabling releases
 * the keys held on pages, so nothing stays down.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { Focusable, InputFocus } from "../InputFocus.js";
import { Modifier, type ModifierMask } from "../modifiers.js";
import type { PressableButton } from "../mouse/MouseController.js";
import type { PhysicalInputSource, PhysicalKeyEvent, PhysicalMouseEvent } from "./PhysicalInputSource.js";

/** A page as the router sees it. */
export interface PhysicalInputTarget extends Focusable {
  physicalKey(event: PhysicalKeyEvent): void;
  physicalMouse(event: PhysicalMouseEvent, modifiers: ModifierMask): void;
}

export interface PhysicalInputRouterOptions {
  /**
   * Called for Ctrl+C on the PC's keyboard, which then reaches no page: set it
   * while the devices are grabbed, when the terminal gets no keys.
   */
  onInterrupt?: () => void;
}

const log = logger("hw-inputs");

export class PhysicalInputRouter implements Disposable {
  /** Keys (by DOM code) and buttons held, and the page each went to. */
  private readonly keyOwners = new Map<string, PhysicalInputTarget>();
  private readonly buttonOwners = new Map<PressableButton, PhysicalInputTarget>();
  private isEnabled = true;

  private readonly onKey = (event: PhysicalKeyEvent): void => this.routeKey(event);
  private readonly onMouse = (event: PhysicalMouseEvent): void => this.routeMouse(event);

  constructor(
    private readonly source: PhysicalInputSource,
    private readonly focus: InputFocus<PhysicalInputTarget>,
    private readonly options: PhysicalInputRouterOptions = {},
  ) {
    source.on("key", this.onKey);
    source.on("mouse", this.onMouse);
  }

  /** Whether the pages get the keyboard and mouse. */
  get enabled(): boolean {
    return this.isEnabled;
  }

  /** Sends the keyboard and mouse to the pages, or to none; disabling releases the keys held on pages. */
  setEnabled(enabled: boolean): void {
    if (enabled === this.isEnabled) return;
    this.isEnabled = enabled;
    if (enabled) return;
    const owners = new Set([...this.keyOwners.values(), ...this.focus.keyObservers]);
    this.keyOwners.clear();
    for (const owner of owners) owner.releaseKeys();
  }

  [Symbol.dispose](): void {
    this.source.off("key", this.onKey);
    this.source.off("mouse", this.onMouse);
    this.keyOwners.clear();
    this.buttonOwners.clear();
  }

  private routeKey(event: PhysicalKeyEvent): void {
    this.focus.modifiers.update(event.code, event.state !== "up");
    // The key's press went nowhere, or its page was released when the router was disabled.
    if (!this.isEnabled) return;
    if (this.options.onInterrupt !== undefined && event.code === "KeyC" && event.state === "down" && this.focus.modifiers.only(Modifier.Control)) {
      log.info("Ctrl+C on the keyboard: ending the app");
      this.options.onInterrupt();
      return;
    }
    const owner = this.routeToOwner(event);
    // Observers see every key; one that is the owner already has it.
    for (const observer of this.focus.keyObservers) {
      if (observer !== owner) observer.physicalKey(event);
    }
  }

  /** Sends a key to the page that has (or had, for its press) the keyboard; returns that page. */
  private routeToOwner(event: PhysicalKeyEvent): PhysicalInputTarget | undefined {
    if (event.state === "up") {
      const owner = this.keyOwners.get(event.code);
      this.keyOwners.delete(event.code);
      owner?.physicalKey(event);
      return owner;
    }
    const focused = this.focus.keyboard;
    if (focused === null) return undefined;
    // A repeat keeps going to the page that got the press.
    const owner = event.state === "repeat" ? (this.keyOwners.get(event.code) ?? focused) : focused;
    this.keyOwners.set(event.code, owner);
    owner.physicalKey(event);
    return owner;
  }

  private routeMouse(event: PhysicalMouseEvent): void {
    const modifiers = this.focus.modifiers.mask;
    if (!this.isEnabled && !(event.type === "button" && event.state === "up")) return;
    if (event.type !== "button") {
      this.focus.pointer?.physicalMouse(event, modifiers);
      return;
    }
    if (event.state === "up") {
      const owner = this.buttonOwners.get(event.button);
      this.buttonOwners.delete(event.button);
      owner?.physicalMouse(event, modifiers);
      return;
    }
    const pointed = this.focus.pointer;
    if (pointed === null) return;
    this.buttonOwners.set(event.button, pointed);
    pointed.physicalMouse(event, modifiers);
  }
}
