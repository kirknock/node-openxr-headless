/**
 * InputOwnership and DeviceFilter (src/hw-inputs/): who has the PC's keyboard and
 * mouse, with a fake node-openxr-inputs Inputs, and the inputs.ignoreDevices filter.
 *
 * Asserts:
 *   - with grab: "exclusive" once every device is grabbed, "waiting" (release the keys) before
 *   - giveToOthers releases the grab ("others"); takeForApp grabs again; toggle switches; each change is heard once
 *   - an EBUSY grab warning gives "waiting" with the WayVR hint when WayVR was seen (another program's
 *     otherwise); grabbing every device then gives "exclusive"; a warning in others mode is ignored
 *   - without grab: "shared", and nothing is ever grabbed
 *   - the default filter skips "WayVR Keyboard" and "WayVR Mouse" (and notes WayVR), keeps other names;
 *     an empty list keeps everything
 */
import { EventEmitter } from "node:events";
import { DeviceFilter } from "../../src/hw-inputs/deviceFilter.js";
import { InputOwnership } from "../../src/hw-inputs/InputOwnership.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

class FakeInputs extends EventEmitter<{ warning: [{ kind: string; message: string }] }> {
  readonly grabbed = new Set<string>();
  wantGrab = false;
  constructor(readonly paths: string[]) {
    super();
  }
  devices(): Array<{ path: string }> {
    return this.paths.map((path) => ({ path }));
  }
  isGrabbed(path: string): boolean {
    return this.grabbed.has(path);
  }
  setGrab(value: boolean): void {
    this.wantGrab = value;
    if (!value) this.grabbed.clear();
  }
  grabAll(): void {
    for (const path of this.paths) this.grabbed.add(path);
  }
}

const EBUSY = { kind: "grab", message: "cannot grab /dev/input/event3 (AT keyboard): EBUSY — another process holds an exclusive grab" };

{
  const inputs = new FakeInputs(["/dev/input/event3", "/dev/input/event4"]);
  let wayvr = false;
  const owner = new InputOwnership(inputs, { grab: true, wayvrSeen: () => wayvr, pollMs: 60_000 });
  let changes = 0;
  owner.on("change", () => changes++);
  check("a grab not done yet: waiting, release the keys", owner.state === "waiting" && owner.hint === "release the keys" && owner.mode === "app");
  inputs.grabAll();
  owner.refresh();
  check("every device grabbed: exclusive", owner.state === "exclusive" && owner.hint === null && changes === 1);
  owner.refresh();
  check("no change, nothing heard", changes === 1);

  owner.giveToOthers();
  check("giveToOthers releases the grab", owner.state === "others" && owner.mode === "others" && !inputs.wantGrab && inputs.grabbed.size === 0 && changes === 2);
  inputs.emit("warning", EBUSY);
  check("a grab warning in others mode is ignored", owner.state === "others" && changes === 2);

  wayvr = true;
  owner.takeForApp();
  check("takeForApp grabs again", inputs.wantGrab && owner.mode === "app" && owner.state === "waiting");
  inputs.emit("warning", EBUSY);
  check("EBUSY with WayVR seen: press Super+Z", owner.state === "waiting" && owner.hint === "WayVR has them: press Super+Z");
  inputs.grabAll();
  owner.refresh();
  check("WayVR let go and every device is grabbed: exclusive", owner.state === "exclusive" && owner.hint === null);

  owner.toggle();
  check("toggle gives them to the others", owner.state === "others");
  wayvr = false;
  owner.toggle();
  inputs.emit("warning", EBUSY);
  check("toggle takes them back; EBUSY without WayVR: another program", owner.state === "waiting" && owner.hint === "another program has them");
  owner[Symbol.dispose]();
  check("disposed: warnings no longer heard", inputs.listenerCount("warning") === 0);
}

{
  const inputs = new FakeInputs(["/dev/input/event3"]);
  const owner = new InputOwnership(inputs, { grab: false });
  check("without grab: shared", owner.state === "shared");
  owner.giveToOthers();
  check("others, nothing grabbed", owner.state === "others" && !inputs.wantGrab);
  owner.takeForApp();
  check("back to shared, still nothing grabbed", owner.state === "shared" && !inputs.wantGrab);
  owner[Symbol.dispose]();
}

{
  const filter = new DeviceFilter(["^WayVR (Keyboard|Mouse)$"]);
  const device = (name: string, path = `/dev/input/${name}`) => ({ name, path });
  check("a real keyboard is read", filter.accepts(device("AT Translated Set 2 keyboard")) && !filter.wayvrSeen);
  check("WayVR's keyboard and mouse are skipped", !filter.accepts(device("WayVR Keyboard")) && !filter.accepts(device("WayVR Mouse")));
  check("and WayVR is noted", filter.wayvrSeen);
  check("other WayVR-like names are read", filter.accepts(device("WayVR Something")) && filter.accepts(device("My WayVR Keyboard")) && filter.accepts(device("wayvr keyboard")));
  const none = new DeviceFilter([]);
  check("an empty list reads everything", none.accepts(device("WayVR Keyboard")) && !none.wayvrSeen);
}

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
