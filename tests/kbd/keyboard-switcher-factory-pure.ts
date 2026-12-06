/**
 * createKeyboardSwitcher (src/hw-inputs/keyboardSwitcher.ts): the settings name to a switcher of
 * @kirknock/node-openxr-inputs-layouts (whose own tests cover the switchers).
 *
 * Asserts:
 *   - "dummy" makes a DummyKeyboardSwitcher, which knows no layout and tells the application's notifications
 *   - a desktop whose tool is missing ("sway" without swaymsg) falls back to the dummy one
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DummyKeyboardSwitcher, type LayoutChange } from "@kirknock/node-openxr-inputs-layouts";
import { createKeyboardSwitcher } from "../../src/hw-inputs/keyboardSwitcher.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

const dummy = await createKeyboardSwitcher("dummy");
check('"dummy" makes a DummyKeyboardSwitcher', dummy instanceof DummyKeyboardSwitcher && dummy.layout === null);
const heard: LayoutChange[] = [];
dummy.subscribe((change) => void heard.push(change));
dummy.notifyLayoutChanged("ru");
check("it tells the application's notification", heard.length === 1 && heard[0].layout === "ru" && heard[0].source === "application");
dummy[Symbol.dispose]();

const path = process.env.PATH;
process.env.PATH = join(tmpdir(), "no-such-bin");
const fallback = await createKeyboardSwitcher("sway");
process.env.PATH = path;
check('"sway" without swaymsg falls back to the dummy one', fallback instanceof DummyKeyboardSwitcher);
fallback[Symbol.dispose]();

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
