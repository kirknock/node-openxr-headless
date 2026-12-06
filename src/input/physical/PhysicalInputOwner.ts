/**
 * Who has the PC's keyboard and mouse: these panes, or the other programs
 * (the desktop, and through it WayVR's screens or its own apps). The panes
 * only show and switch it; the app keeps it (xr-headless-browser-app
 * does it for node-openxr-inputs: InputOwnership), grabbing the devices while the panes have them.
 *
 *   exclusive  the panes have them, grabbed: nothing else sees them
 *   waiting    the panes want them grabbed, but keys are still held or another program holds a grab
 *   shared     the panes have them, not grabbed: the desktop sees them too (inputs.grabInputs false)
 *   others     the panes ignore them and nothing is grabbed: the desktop and WayVR have them
 */
export type PhysicalInputOwnerState = "exclusive" | "waiting" | "shared" | "others";

export interface PhysicalInputOwner {
  readonly state: PhysicalInputOwnerState;
  /** What the user can do about a "waiting" state ("press Super+Z in WayVR"); null otherwise. */
  readonly hint: string | null;
  /** Gives the keyboard and mouse to the panes. */
  takeForApp(): void;
  /** Lets the desktop and WayVR have them. */
  giveToOthers(): void;
  /** Switches between the two. */
  toggle(): void;
  on(event: "change", listener: () => void): unknown;
  off(event: "change", listener: () => void): unknown;
}
