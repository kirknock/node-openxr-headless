/**
 * The settings file's "inputs" section: the PC's keyboards and mice, read
 * from /dev/input, the keyboard switcher that tells the panes' keyboards the
 * layout, and the layouts the virtual keyboard page offers.
 *
 *   "inputs": { "grabInputs": false, "noInputs": false, "ignoreDevices": ["^WayVR (Keyboard|Mouse)$"],
 *               "keyboardSwitcher": "dummy", "layoutsToPreload": ["us", "gb"], "layoutDefault": "us" }
 *
 * Layouts are named as the app's layout changes carry them: "us", "gb",
 * "fr(nodeadkeys)" (@kirknock/node-openxr-inputs-layouts/xkb-layouts.json lists the desktop's).
 * ignoreDevices are regular expressions (case-sensitive) matched against a device's name; the
 * default skips WayVR's virtual keyboard and mouse, which WayVR types and points with on the desktop.
 * A field left out keeps its default; a wrong type, a name that isn't one of
 * the choices (exact case), an invalid regular expression or an empty layout name is an error.
 */

/** The keyboard switchers the settings file can name (hw-inputs/keyboardSwitcher.ts makes them). */
export const KEYBOARD_SWITCHERS = ["X11", "dummy", "gnome", "kdeplasma", "sway", "hyprland"] as const;
export type KeyboardSwitcherName = (typeof KEYBOARD_SWITCHERS)[number];

export interface InputsConfigJson {
  /** Take the PC's keyboards and mice exclusively while running: the desktop and the terminal stop seeing them (Ctrl+C on the keyboard still ends the app). */
  grabInputs: boolean;
  /** Don't read the PC's keyboards and mice: the panes take the controllers only, and the 360° photo shortcuts are off. */
  noInputs: boolean;
  /** Regular expressions: a keyboard or mouse whose name matches one is neither read nor grabbed. */
  ignoreDevices: string[];
  /**
   * Which keyboard switcher follows the keyboard layout: "X11" watches the X server; on Wayland (no
   * common way to read it) "gnome", "kdeplasma", "sway" or "hyprland" watches that desktop; "dummy"
   * only the application.
   */
  keyboardSwitcher: KeyboardSwitcherName;
  /** The layouts the virtual keyboard page offers from the start, as buttons, before the app reports others. */
  layoutsToPreload: string[];
  /** The layout the virtual keyboard page shows until the app reports one, and for one it has no keys for. */
  layoutDefault: string;
}

const DEFAULTS: Readonly<InputsConfigJson> = {
  grabInputs: false,
  noInputs: false,
  ignoreDevices: ["^WayVR (Keyboard|Mouse)$"],
  keyboardSwitcher: "dummy",
  layoutsToPreload: ["us", "gb"],
  layoutDefault: "us",
};

const CHOICES: Partial<Record<keyof InputsConfigJson, readonly string[]>> = { keyboardSwitcher: KEYBOARD_SWITCHERS };

function field<K extends keyof InputsConfigJson>(json: Record<string, unknown>, key: K, source: string): InputsConfigJson[K] | undefined {
  const value = json[key];
  if (value === undefined) return undefined;
  if (key === "layoutsToPreload") {
    if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && name !== "")) {
      throw new Error(`${source}: "${key}" must be an array of layout names, got ${JSON.stringify(value)}`);
    }
    return value as InputsConfigJson[K];
  }
  if (key === "ignoreDevices") {
    if (!Array.isArray(value) || !value.every((pattern) => typeof pattern === "string" && pattern !== "")) {
      throw new Error(`${source}: "${key}" must be an array of regular expressions, got ${JSON.stringify(value)}`);
    }
    for (const pattern of value as string[]) {
      try {
        new RegExp(pattern);
      } catch (err) {
        throw new Error(`${source}: "${key}": ${JSON.stringify(pattern)} is not a valid regular expression: ${(err as Error).message}`);
      }
    }
    return value as InputsConfigJson[K];
  }
  if (key === "layoutDefault" && value === "") throw new Error(`${source}: "${key}" must be a layout name, got ""`);
  const expected = typeof DEFAULTS[key];
  if (typeof value !== expected) throw new Error(`${source}: "${key}" must be a ${expected}, got ${JSON.stringify(value)}`);
  const choices = CHOICES[key];
  if (choices !== undefined && !choices.includes(value as string)) {
    throw new Error(`${source}: "${key}" must be one of ${choices.map((c) => JSON.stringify(c)).join(", ")}, got ${JSON.stringify(value)}`);
  }
  return value as InputsConfigJson[K];
}

export class InputsConfig implements InputsConfigJson {
  grabInputs: boolean;
  noInputs: boolean;
  ignoreDevices: string[];
  keyboardSwitcher: KeyboardSwitcherName;
  layoutsToPreload: string[];
  layoutDefault: string;

  constructor(fields: Partial<InputsConfigJson> = {}) {
    this.grabInputs = fields.grabInputs ?? DEFAULTS.grabInputs;
    this.noInputs = fields.noInputs ?? DEFAULTS.noInputs;
    this.ignoreDevices = [...(fields.ignoreDevices ?? DEFAULTS.ignoreDevices)];
    this.keyboardSwitcher = fields.keyboardSwitcher ?? DEFAULTS.keyboardSwitcher;
    this.layoutsToPreload = [...(fields.layoutsToPreload ?? DEFAULTS.layoutsToPreload)];
    this.layoutDefault = fields.layoutDefault ?? DEFAULTS.layoutDefault;
  }

  static fromJSON(value: unknown, source = "inputs"): InputsConfig {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${source}: expected a JSON object`);
    const json = value as Record<string, unknown>;
    return new InputsConfig({
      grabInputs: field(json, "grabInputs", source),
      noInputs: field(json, "noInputs", source),
      ignoreDevices: field(json, "ignoreDevices", source),
      keyboardSwitcher: field(json, "keyboardSwitcher", source),
      layoutsToPreload: field(json, "layoutsToPreload", source),
      layoutDefault: field(json, "layoutDefault", source),
    });
  }

  toJSON(): InputsConfigJson {
    return {
      grabInputs: this.grabInputs,
      noInputs: this.noInputs,
      ignoreDevices: [...this.ignoreDevices],
      keyboardSwitcher: this.keyboardSwitcher,
      layoutsToPreload: [...this.layoutsToPreload],
      layoutDefault: this.layoutDefault,
    };
  }
}
