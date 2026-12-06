/**
 * The PhysicalInputOwner over node-openxr-inputs: the panes' mode ("app" or
 * "others") and what the devices' grab has become.
 *
 * In app mode with grab, every device is grabbed (EVIOCGRAB). The library
 * defers a device's grab while one of its keys is held, and a grab fails with
 * EBUSY while another program holds one (WayVR after Super+Z). It retries on
 * the device's next event, which comes once that program lets go, so the state
 * stays "waiting" until every device is grabbed. The library reports no grab
 * changes, so they are polled. In others mode nothing is grabbed; the panes
 * then ignore the events (PhysicalInputRouter.setEnabled).
 */
import { EventEmitter } from "node:events";
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { PhysicalInputOwner, PhysicalInputOwnerState } from "../input/physical/PhysicalInputOwner.js";

/** The part of node-openxr-inputs' Inputs used here; a test passes a fake. */
export interface GrabbableInputs {
  devices(): ReadonlyArray<{ readonly path: string }>;
  isGrabbed(path: string): boolean;
  setGrab(value: boolean): void;
  on(event: "warning", listener: (warning: { kind: string; message: string }) => void): unknown;
  off(event: "warning", listener: (warning: { kind: string; message: string }) => void): unknown;
}

export interface InputOwnershipOptions {
  /** The panes grab the devices while they have them (inputs.grabInputs). */
  grab: boolean;
  /** Whether WayVR is running (its devices were seen), for the hint. */
  wayvrSeen?: () => boolean;
  /** How often the grab is checked, in milliseconds. */
  pollMs?: number;
}

export type InputOwnershipMode = "app" | "others";

const log = logger("hw-inputs");

export class InputOwnership extends EventEmitter<{ change: [] }> implements PhysicalInputOwner, Disposable {
  private currentMode: InputOwnershipMode = "app";
  /** A grab failed with EBUSY since the panes last asked for one. */
  private blockedByOther = false;
  private current: { state: PhysicalInputOwnerState; hint: string | null };
  private readonly timer: NodeJS.Timeout | null;
  private readonly grab: boolean;
  private readonly wayvrSeen: () => boolean;

  private readonly onWarning = (warning: { kind: string; message: string }): void => {
    if (warning.kind !== "grab" || !warning.message.includes("EBUSY") || this.currentMode !== "app") return;
    this.blockedByOther = true;
    this.refresh();
  };

  constructor(
    private readonly inputs: GrabbableInputs,
    { grab, wayvrSeen = () => false, pollMs = 250 }: InputOwnershipOptions,
  ) {
    super();
    this.grab = grab;
    this.wayvrSeen = wayvrSeen;
    inputs.on("warning", this.onWarning);
    this.current = this.compute();
    this.timer = grab ? setInterval(() => this.refresh(), pollMs).unref() : null;
  }

  get mode(): InputOwnershipMode {
    return this.currentMode;
  }

  get state(): PhysicalInputOwnerState {
    return this.current.state;
  }

  get hint(): string | null {
    return this.current.hint;
  }

  takeForApp(): void {
    if (this.currentMode === "app") return;
    this.currentMode = "app";
    log.info("the panes take the keyboard and mouse");
    if (this.grab) this.inputs.setGrab(true);
    this.refresh();
  }

  giveToOthers(): void {
    if (this.currentMode === "others") return;
    this.currentMode = "others";
    this.blockedByOther = false;
    log.info("the keyboard and mouse go to the desktop and WayVR");
    if (this.grab) this.inputs.setGrab(false);
    this.refresh();
  }

  toggle(): void {
    if (this.currentMode === "app") this.giveToOthers();
    else this.takeForApp();
  }

  /** Reads the grab again; emits "change" if the state or the hint changed. */
  refresh(): void {
    const next = this.compute();
    if (next.state === "exclusive") this.blockedByOther = false;
    if (next.state === this.current.state && next.hint === this.current.hint) return;
    this.current = next;
    log.info(`keyboard and mouse: ${next.state}${next.hint === null ? "" : ` (${next.hint})`}`);
    this.emit("change");
  }

  [Symbol.dispose](): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.inputs.off("warning", this.onWarning);
  }

  private compute(): { state: PhysicalInputOwnerState; hint: string | null } {
    if (this.currentMode === "others") return { state: "others", hint: null };
    if (!this.grab) return { state: "shared", hint: null };
    if (this.inputs.devices().every((device) => this.inputs.isGrabbed(device.path))) return { state: "exclusive", hint: null };
    if (!this.blockedByOther) return { state: "waiting", hint: "release the keys" };
    return { state: "waiting", hint: this.wayvrSeen() ? "WayVR has them: press Super+Z" : "another program has them" };
  }
}
