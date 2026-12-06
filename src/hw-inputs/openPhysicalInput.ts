/**
 * Opens the PC's keyboards and mice with node-openxr-inputs (evdev, below X11
 * and Wayland) for the headless panes. Without permission to read
 * /dev/input, or without the package's native parts, the app goes on without
 * them: the panes then take the controllers only. Devices matching
 * inputs.ignoreDevices (WayVR's virtual ones by default) are left alone.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import { DeviceFilter } from "./deviceFilter.js";
import { EvdevInputSource } from "./EvdevInputSource.js";
import { InputOwnership } from "./InputOwnership.js";

export interface PhysicalInput {
  /** The devices' events as the panes take them (PaneHostOptions.physicalInput). */
  readonly source: EvdevInputSource;
  /** Whether the panes grab the devices while they have them (inputs.grabInputs). */
  readonly grabbed: boolean;
  /** Who has the devices now: the panes or the other programs; switched at run time. */
  readonly ownership: InputOwnership;
  /** Stops reading and releases a grab. */
  close(): Promise<void>;
}

export interface OpenPhysicalInputOptions {
  /** Take the devices exclusively while the panes have them. */
  grab?: boolean;
  /** Regular expressions: a device whose name matches one is neither read nor grabbed (inputs.ignoreDevices). */
  ignoreDevices?: readonly string[];
}

const log = logger("hw-inputs");

/** The keyboards and mice, or null if they can't be read. */
export async function openPhysicalInput({ grab = false, ignoreDevices = [] }: OpenPhysicalInputOptions = {}): Promise<PhysicalInput | null> {
  try {
    // Loaded only here, so a run without the PC's input never loads the package.
    const { openInputs, permissionHint } = await import("@kirknock/node-openxr-inputs");
    const filter = new DeviceFilter(ignoreDevices);
    const inputs = await openInputs({ grab, filter: filter.accepts });
    for (const warning of inputs.startupWarnings) log.warn(warning.message);
    if (inputs.startupWarnings.some((warning) => warning.kind === "permission")) log.warn(permissionHint());
    inputs.on("warning", (warning) => log.warn(warning.message));
    inputs.on("error", (err) => log.error("reading input devices failed:", err));
    const devices = inputs.devices();
    log.info(`${devices.length} device(s)${grab ? " (grabbed)" : ""}: ${devices.map((device) => `${device.name} (${device.path})`).join(", ") || "none"}`);
    const source = new EvdevInputSource(inputs);
    const ownership = new InputOwnership(inputs, { grab, wayvrSeen: () => filter.wayvrSeen });
    return {
      source,
      grabbed: grab,
      ownership,
      close: async () => {
        ownership[Symbol.dispose]();
        source[Symbol.dispose]();
        await inputs.close();
      },
    };
  } catch (err) {
    log.warn("no keyboard and mouse input for the panes:", err);
    return null;
  }
}
