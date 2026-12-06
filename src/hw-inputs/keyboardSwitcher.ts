/**
 * Makes the keyboard switcher the application uses (@kirknock/node-openxr-inputs-layouts), by its name
 * in the settings file ("keyboardSwitcher"):
 *
 *   "X11"        X11KeyboardSwitcher: watches the X server's selected layout
 *   "gnome"      GnomeKeyboardSwitcher: GNOME's input sources (gsettings)
 *   "kdeplasma"  KDEPlasmaKeyboardSwitcher: KWin's org.kde.keyboard (gdbus)
 *   "sway"       SwayKeyboardSwitcher: Sway's IPC (swaymsg)
 *   "hyprland"   HyprlandKeyboardSwitcher: hyprctl and Hyprland's event socket
 *   "dummy"      DummyKeyboardSwitcher: watches nothing, only the application's notifications
 *
 * A switcher that can't start (not that desktop, its tool missing) falls back
 * to the dummy one, with a warning: the app runs on, it just doesn't follow
 * the desktop's layout. The application makes one and disposes it at the end.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { KeyboardSwitcherName } from "../config/inputs-config.js";
import type { LayoutSwitcher } from "@kirknock/node-openxr-inputs-layouts";
import { DummyKeyboardSwitcher } from "@kirknock/node-openxr-inputs-layouts/platforms/DummyKeyboardSwitcher.js";

const log = logger("kbd");

/** Each desktop's switcher, loaded only when named: a dummy run never loads koffi or libX11. */
const PLATFORMS: Readonly<Record<Exclude<KeyboardSwitcherName, "dummy">, () => Promise<LayoutSwitcher>>> = {
  X11: async () => new (await import("@kirknock/node-openxr-inputs-layouts/platforms/X11KeyboardSwitcher.js")).X11KeyboardSwitcher(),
  gnome: async () => new (await import("@kirknock/node-openxr-inputs-layouts/platforms/GnomeKeyboardSwitcher.js")).GnomeKeyboardSwitcher(),
  kdeplasma: async () => new (await import("@kirknock/node-openxr-inputs-layouts/platforms/KDEPlasmaKeyboardSwitcher.js")).KDEPlasmaKeyboardSwitcher(),
  sway: async () => new (await import("@kirknock/node-openxr-inputs-layouts/platforms/SwayKeyboardSwitcher.js")).SwayKeyboardSwitcher(),
  hyprland: async () => new (await import("@kirknock/node-openxr-inputs-layouts/platforms/HyprlandKeyboardSwitcher.js")).HyprlandKeyboardSwitcher(),
};

export async function createKeyboardSwitcher(name: KeyboardSwitcherName): Promise<LayoutSwitcher> {
  if (name === "dummy") {
    log.info("keyboard switcher: dummy (the application's notifications only)");
    return new DummyKeyboardSwitcher();
  }
  const start = PLATFORMS[name];
  if (start === undefined) throw new Error(`unknown keyboard switcher "${String(name)}"`);
  try {
    const switcher = await start();
    log.info(`keyboard switcher: ${name}, layout ${switcher.layout ?? "unknown"}`);
    return switcher;
  } catch (err) {
    // Usually not that desktop (its tool or service missing): the message says which.
    log.warn(`keyboard switcher: ${name} can't start, using the dummy one: ${err instanceof Error ? err.message : String(err)}`);
    return new DummyKeyboardSwitcher();
  }
}
