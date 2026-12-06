/**
 * A page closes, hides and shows its own pane through xr_pane, in headless Chrome
 * (npm run test:browser), with a stand-in for the Babylon pane.
 *
 * Asserts:
 *   - every page has window.xr_pane, a keyboard page or not
 *   - {"type":"hide"} hides the view and its pane; the page runs on and {"type":"show"} brings it back
 *   - a message that isn't one changes nothing
 *   - {"type":"close"} closes the view and disposes the pane; the page is kept for the next pane
 */
import { Observable } from "@babylonjs/core";
import { HeadlessBrowser } from "../../src/browser/HeadlessBrowser.js";
import { InputFocus } from "../../src/input/InputFocus.js";
import type { HeadlessPane } from "../../src/pane/HeadlessPane.js";
import { PageView } from "../../src/PageView.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

/** Waits up to 5 s for the condition. */
async function until(condition: () => boolean): Promise<boolean> {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (condition()) return true;
  }
  return condition();
}

/** What PageView uses of a HeadlessPane, recording whether it is shown and disposed. */
function fakePane() {
  const state = { visible: true, disposed: false };
  const pane = {
    onControllerButtonObservable: new Observable(),
    onControllerPointerObservable: new Observable(),
    imageMesh: { onDisposeObservable: new Observable() },
    setImage: async () => undefined,
    show: () => void (state.visible = true),
    hide: () => void (state.visible = false),
    hideCursor: () => undefined,
    showCursor: () => undefined,
    dispose: () => void (state.disposed = true),
  };
  return { pane: pane as unknown as HeadlessPane, state };
}

const PAGE = "data:text/html,<p>pane</p>";
await using browser = await HeadlessBrowser.launch();
const focus = new InputFocus<PageView>();
const { pane, state } = fakePane();
const view = await PageView.open(browser, focus, pane, { url: PAGE, width: 320, height: 200 });
const page = view.page.puppeteerPage;
// Strings: the tests have no DOM types.
const send = (payload: string) => page.evaluate(`window.xr_pane(${JSON.stringify(payload)})`);

// PageView.open doesn't wait for the load.
await page.waitForFunction('document.querySelector("p") !== null');
check("the page has xr_pane", (await page.evaluate("typeof window.xr_pane")) === "function");
await send('{"type":"hide"}');
check("hide hides the view and its pane", (await until(() => view.isHidden)) && !state.visible);
await send('{"type":"show"}');
check("show brings it back", (await until(() => !view.isHidden)) && state.visible);
await send('{"type":"open"}');
await new Promise((resolve) => setTimeout(resolve, 200));
check("a message that isn't one changes nothing", !view.isHidden && !view.isClosed);
await send('{"type":"close"}');
check("close closes the view and disposes the pane", (await until(() => view.isClosed)) && state.disposed);
await view.closed;
check("the page is kept for the next pane", browser.idlePageCount === 1);

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
