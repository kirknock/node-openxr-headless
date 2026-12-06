/**
 * The keyboard layout as the panes follow it: the application's switcher,
 * LayoutSwitcherSource and followKeyboardLayout, without devices or Chrome.
 *
 * Asserts:
 *   - focus.layout starts as the switcher's layout, then follows each change
 *   - the source reports the layout too
 *   - the application's notification (the virtual keyboard's request) is followed like a desktop change
 *   - a switcher with no layout yet leaves focus.layout null until the first change
 *   - after disposing the follower, then the source, a change reaches nothing
 */
import { followKeyboardLayout, InputFocus } from "../../src/index.js";
import { LayoutSwitcherSource } from "../../src/hw-inputs/LayoutSwitcherSource.js";
import { KeyboardSwitcher } from "@kirknock/node-openxr-inputs-layouts";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

const page = { releaseKeys(): void {}, hideCursor(): void {} };

/** A desktop switch, as a platform switcher reports it. */
class FakeDesktop extends KeyboardSwitcher {
  read(layout: string): void {
    this.layoutRead(layout);
  }
}

{
  const switcher = new FakeDesktop("us");
  const source = new LayoutSwitcherSource(switcher);
  const focus = new InputFocus<typeof page>();
  const follower = followKeyboardLayout(source, focus);
  check("starts as the switcher's layout", focus.layout === "us");
  switcher.read("ru");
  check("follows a desktop change", focus.layout === "ru" && source.layout === "ru");
  switcher.notifyLayoutChanged("de");
  check("follows the application's notification", focus.layout === "de");
  follower[Symbol.dispose]();
  switcher.notifyLayoutChanged("fr");
  check("a disposed follower changes nothing", focus.layout === "de");
  source[Symbol.dispose]();
  let heard = 0;
  source.on("state", () => heard++);
  switcher.notifyLayoutChanged("it");
  check("a disposed source reports nothing", heard === 0);
}

{
  const switcher = new KeyboardSwitcher();
  const focus = new InputFocus<typeof page>();
  followKeyboardLayout(new LayoutSwitcherSource(switcher), focus);
  check("no layout yet: unknown", focus.layout === null);
  switcher.notifyLayoutChanged("us");
  check("then the first change", focus.layout === "us");
}

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
