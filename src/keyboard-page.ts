/**
 * The prebuilt virtual keyboard page (web/, built by Vite into
 * dist/keyboard-page), for an app that serves its pages with Express and has no
 * React client of its own. Its files expect to be served under /keyboard/, so
 * the page's address is <server>/keyboard:
 *
 *   const app = express();
 *   mountKeyboardPage(app);
 *   app.listen(5180);   // open a pane on http://127.0.0.1:5180/keyboard
 *
 * Another server serves KEYBOARD_PAGE_ROOT the same way: index.html for
 * /keyboard, the other files under /keyboard/. An app with its own React
 * client renders the page itself instead (web/keyboard.js).
 *
 * Needs express, an optional peer of this package.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

/** One level up from this file, whether it runs from src/ or dist/. */
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The built page: index.html and assets/. */
export const KEYBOARD_PAGE_ROOT = join(packageRoot, "dist", "keyboard-page");

/** The path the page is built for. */
export const KEYBOARD_PAGE_PATH = "/keyboard";

/** Serves the page at /keyboard (and /keyboard/) and its files under /keyboard/. */
export function mountKeyboardPage(app: express.Application): void {
  const sendIndex = (_req: express.Request, res: express.Response): void =>
    // Relative to root: with an absolute path, send rejects any dot-folder on the way, such as an AppImage's /tmp/.mount_*.
    res.sendFile("index.html", { root: KEYBOARD_PAGE_ROOT });
  app.get([KEYBOARD_PAGE_PATH, `${KEYBOARD_PAGE_PATH}/`], sendIndex);
  app.use(KEYBOARD_PAGE_PATH, express.static(KEYBOARD_PAGE_ROOT, { index: false }));
}
