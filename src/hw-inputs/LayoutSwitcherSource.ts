/**
 * The application's layout switcher (@kirknock/node-openxr-inputs-layouts) as the panes'
 * KeyboardLayoutSource: its layout, and each change as a "state" event. The
 * panes get this, never the switcher, which stays the application's to dispose.
 */
import { EventEmitter } from "node:events";
import type { KeyboardLayoutSource, KeyboardStateEvent } from "../input/KeyboardLayout.js";
import type { LayoutChange, LayoutSwitcher } from "@kirknock/node-openxr-inputs-layouts";

export class LayoutSwitcherSource extends EventEmitter<{ state: [KeyboardStateEvent] }> implements KeyboardLayoutSource, Disposable {
  private readonly onChange = (change: LayoutChange): void => void this.emit("state", { type: "state", layout: change.layout });

  constructor(private readonly switcher: LayoutSwitcher) {
    super();
    switcher.subscribe(this.onChange);
  }

  get layout(): string | null {
    return this.switcher.layout;
  }

  /** Stops listening to the switcher; disposing it stays with its owner. */
  [Symbol.dispose](): void {
    this.switcher.unsubscribe(this.onChange);
    this.removeAllListeners();
  }
}
