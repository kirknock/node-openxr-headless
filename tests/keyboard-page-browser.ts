/**
 * The prebuilt keyboard page (dist/keyboard-page, so after npm run build), served
 * by mountKeyboardPage and opened in headless Chrome as a virtual keyboard page
 * (npm run test:browser).
 *
 * Asserts:
 *   - /keyboard and its files are served; another path is not
 *   - the page draws its keys and says it is ready (xr_pane_ready), with no console errors
 *   - clicking "a" sends {"key":"a"} through cdp_keyboard_channel
 */
import type { AddressInfo } from "node:net";
import express from "express";
import { HeadlessBrowser } from "../src/browser/HeadlessBrowser.js";
import { mountKeyboardPage } from "../src/keyboard-page.js";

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

const app = express();
mountKeyboardPage(app);
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

check("/keyboard is served", (await fetch(`${base}/keyboard`)).status === 200);
check("another path is not", (await fetch(`${base}/table`)).status === 404);

await using browser = await HeadlessBrowser.launch();
const page = await browser.newPage({ isVirtualKeyboard: true });
const errors: string[] = [];
page.puppeteerPage.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.puppeteerPage.on("pageerror", (err) => errors.push(String(err)));
const messages: string[] = [];
page.on("keyboard-message", (payload) => messages.push(payload));
let ready = false;
page.on("page-ready", () => (ready = true));

await page.open(`${base}/keyboard`, { width: 1024, height: 400, onFrame: async () => undefined });
await page.puppeteerPage.waitForSelector('.hg-button[data-skbtn="a"]', { timeout: 10000 });
check("the page draws its keys", (await page.puppeteerPage.$$(".hg-button")).length > 50);
check("the page says it is ready", await until(() => ready));

await page.puppeteerPage.click('.hg-button[data-skbtn="a"]');
check(
  'clicking "a" sends it',
  await until(() => messages.some((payload) => (JSON.parse(payload) as { key?: string }).key === "a")),
);
check(`no console errors${errors.length > 0 ? `: ${errors.join(" | ")}` : ""}`, errors.length === 0);

await page.close();
server.closeAllConnections();
server.close();
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
