/**
 * The keyboard layout the panes assume, as a source of its own: it is a
 * setting of the desktop (or of the application), not something the PC's
 * keyboard devices send, so it arrives the same with or without them. hw-inputs/'
 * LayoutSwitcherSource makes one from the application's layout switcher; PaneHost follows it into
 * InputFocus.layout.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { Focusable, InputFocus } from "./InputFocus.js";

/** The keyboard's state changed. */
export interface KeyboardStateEvent {
  type: "state";
  /** The keyboard layout selected now, by XKB name: "us", "ru", "de(nodeadkeys)". */
  layout: string;
}

/** One overload per event, so a typed EventEmitter and a plain one both fit. */
export interface KeyboardLayoutSource {
  /** The layout selected now, or null before anything is known; "state" tells of each change. */
  readonly layout: string | null;
  on(event: "state", listener: (event: KeyboardStateEvent) => void): unknown;
  off(event: "state", listener: (event: KeyboardStateEvent) => void): unknown;
}

/** What a virtual keyboard page asks for (the settings file's inputs.layoutsToPreload and inputs.layoutDefault). */
export interface KeyboardSettings {
  /** The layouts it offers from the start, by the names layout changes carry. */
  layoutsToPreload: readonly string[];
  /** The layout it shows until told one, and for one it has no keys for. */
  layoutDefault: string;
}

const log = logger("pane");

/** Keeps focus.layout the source's layout: now, then at each change, until disposed. */
export function followKeyboardLayout<T extends Focusable>(source: KeyboardLayoutSource, focus: InputFocus<T>): Disposable {
  focus.layout = source.layout;
  const onState = (event: KeyboardStateEvent): void => {
    log.info(`keyboard layout: ${event.layout}`);
    focus.layout = event.layout;
  };
  source.on("state", onState);
  return { [Symbol.dispose]: () => void source.off("state", onState) };
}
