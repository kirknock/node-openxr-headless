/**
 * The settings' inputs.ignoreDevices as node-openxr-inputs' device filter: a
 * keyboard or mouse whose name matches one of the patterns is neither read
 * nor grabbed, now or when it is plugged in later. The default skips WayVR's
 * virtual keyboard and mouse, which WayVR types and points with on the
 * desktop: grabbing them would keep WayVR's keys from the desktop and send
 * them to the panes instead.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";

/** The part of a device the filter looks at (node-openxr-inputs' InputDeviceInfo). */
export interface FilteredDevice {
  readonly path: string;
  readonly name: string;
}

/** WayVR names its virtual devices "WayVR …", and skips devices so named itself. */
const WAYVR_PREFIX = "WayVR";

const log = logger("hw-inputs");

export class DeviceFilter {
  private readonly patterns: readonly RegExp[];
  private readonly logged = new Set<string>();
  private wayvr = false;

  constructor(patterns: readonly string[]) {
    this.patterns = patterns.map((pattern) => new RegExp(pattern));
  }

  /** Whether a WayVR device has been skipped: WayVR is running. */
  get wayvrSeen(): boolean {
    return this.wayvr;
  }

  /** For openInputs' filter: true reads the device. */
  readonly accepts = (device: FilteredDevice): boolean => {
    const match = this.patterns.find((pattern) => pattern.test(device.name));
    if (match === undefined) return true;
    if (device.name.startsWith(WAYVR_PREFIX)) this.wayvr = true;
    if (!this.logged.has(device.path)) {
      this.logged.add(device.path);
      log.info(`ignoring ${device.name} (${device.path}): matches ${match.source}`);
    }
    return false;
  };
}
