/**
 * PhysicalInputRouter's keys with InputFocus' key observers (the virtual
 * keyboard page), with fake pages and a fake PC keyboard.
 *
 * Asserts:
 *   - with no focus, an observer still gets every down, repeat and up; nothing else does
 *   - with a focused page, it and the observer each get every key, once
 *   - an observer that is also the focused page gets each key once
 *   - an up goes to the page that got the press, after the focus moved; the observer gets it too
 *   - Ctrl+C with onInterrupt reaches neither the focus nor an observer
 *   - removeKeyObserver releases the page's keys and stops its keys; forget (hide, close) stops them too
 *   - setEnabled(false) releases the keys held on pages and stops keys, motion and presses; a mouse button
 *     pressed before still gets its release; enabled again, keys flow
 *   - onKeyboardFocus listeners hear each focusKeyboard until disposed
 */
import { EventEmitter } from "node:events";
import { InputFocus } from "../../src/input/InputFocus.js";
import type { PhysicalKeyEvent, PhysicalMouseEvent } from "../../src/input/physical/PhysicalInputSource.js";
import { PhysicalInputRouter, type PhysicalInputTarget } from "../../src/input/physical/PhysicalInputRouter.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

class FakePage implements PhysicalInputTarget {
  keys: string[] = [];
  mouse: string[] = [];
  released = 0;
  physicalKey(event: PhysicalKeyEvent): void {
    this.keys.push(`${event.code}:${event.state}`);
  }
  physicalMouse(event: PhysicalMouseEvent): void {
    this.mouse.push(event.type === "button" ? `${event.button}:${event.state}` : event.type);
  }
  releaseKeys(): void {
    this.released++;
  }
  hideCursor(): void {}
}

function setup(onInterrupt?: () => void) {
  const source = new EventEmitter();
  const focus = new InputFocus<FakePage>();
  const router = new PhysicalInputRouter(source, focus, { onInterrupt });
  const press = (code: string, state: PhysicalKeyEvent["state"]): void => void source.emit("key", { code, state });
  const mouse = (event: PhysicalMouseEvent): void => void source.emit("mouse", event);
  return { focus, router, press, mouse };
}

const show = (page: FakePage): string => page.keys.join(" ");

{
  const { focus, press } = setup();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  press("KeyA", "down");
  press("KeyA", "repeat");
  press("KeyA", "up");
  check("no focus: the observer gets down, repeat and up", show(keyboard) === "KeyA:down KeyA:repeat KeyA:up");
}

{
  const { focus, press } = setup();
  const test = new FakePage();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  focus.focusKeyboard(test);
  press("ShiftLeft", "down");
  press("Digit1", "down");
  press("Digit1", "up");
  press("ShiftLeft", "up");
  const expected = "ShiftLeft:down Digit1:down Digit1:up ShiftLeft:up";
  check("focused page gets every key once", show(test) === expected);
  check("observer gets every key once too", show(keyboard) === expected);
}

{
  const { focus, press } = setup();
  const page = new FakePage();
  focus.addKeyObserver(page);
  focus.focusKeyboard(page);
  press("KeyB", "down");
  press("KeyB", "up");
  check("an observer that has the focus gets each key once", show(page) === "KeyB:down KeyB:up");
}

{
  const { focus, press } = setup();
  const first = new FakePage();
  const second = new FakePage();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  focus.focusKeyboard(first);
  press("KeyC", "down");
  focus.focusKeyboard(second);
  press("KeyC", "up");
  check("the up goes to the page that got the press", show(first) === "KeyC:down KeyC:up" && show(second) === "");
  check("the observer gets that up as well", show(keyboard) === "KeyC:down KeyC:up");
}

{
  let interrupted = 0;
  const { focus, press } = setup(() => interrupted++);
  const test = new FakePage();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  focus.focusKeyboard(test);
  press("ControlLeft", "down");
  press("KeyC", "down");
  check("Ctrl+C interrupts", interrupted === 1);
  check("Ctrl+C reaches neither page", !show(test).includes("KeyC") && !show(keyboard).includes("KeyC"));
}

{
  const { focus, press } = setup();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  focus.removeKeyObserver(keyboard);
  press("KeyD", "down");
  check("removeKeyObserver releases its keys", keyboard.released === 1);
  check("a removed observer gets no keys", show(keyboard) === "");
  focus.removeKeyObserver(keyboard);
  check("removing it again releases nothing", keyboard.released === 1);

  focus.addKeyObserver(keyboard);
  focus.forget(keyboard);
  press("KeyE", "down");
  check("a forgotten page gets no keys", show(keyboard) === "" && focus.keyObservers.size === 0);
}

{
  const { focus, router, press, mouse } = setup();
  const test = new FakePage();
  const keyboard = new FakePage();
  focus.addKeyObserver(keyboard);
  focus.focusKeyboard(test);
  focus.pointAt(test);
  press("KeyA", "down");
  mouse({ type: "button", button: "left", state: "down" });
  router.setEnabled(false);
  check("disabling releases the keys on the page and the observer", test.released === 1 && keyboard.released === 1 && !router.enabled);
  press("KeyA", "up");
  press("KeyB", "down");
  mouse({ type: "move", dx: 1, dy: 1 });
  mouse({ type: "button", button: "right", state: "down" });
  mouse({ type: "button", button: "left", state: "up" });
  check("disabled: no keys reach a page", show(test) === "KeyA:down" && show(keyboard) === "KeyA:down");
  check("disabled: no motion or presses, but the earlier press's release", test.mouse.join(" ") === "left:down left:up");
  router.setEnabled(false);
  check("disabling again releases nothing", test.released === 1);
  router.setEnabled(true);
  press("KeyC", "down");
  check("enabled again, keys flow", show(test) === "KeyA:down KeyC:down");
}

{
  const focus = new InputFocus<FakePage>();
  let heard = 0;
  const listener = focus.onKeyboardFocus(() => heard++);
  const test = new FakePage();
  focus.focusKeyboard(test);
  focus.focusKeyboard(test);
  listener[Symbol.dispose]();
  focus.focusKeyboard(test);
  check("onKeyboardFocus hears each focus, also of the same page, until disposed", heard === 2);
}

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
