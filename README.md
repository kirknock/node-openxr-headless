# @kirknock/node-openxr-headless

[![CI](https://github.com/kirknock/node-openxr-headless/actions/workflows/ci.yml/badge.svg)](https://github.com/kirknock/node-openxr-headless/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@kirknock/node-openxr-headless)](https://www.npmjs.com/package/@kirknock/node-openxr-headless)

Web pages as panes in a Node.js OpenXR scene (Babylon.js). A headless Chrome,
driven by Puppeteer, renders each page; its screencast is drawn on a pane that
controller lasers click, drag, move and resize. Keys come from the PC's
keyboard or from a virtual keyboard page, which this package also ships.

- `src/` (Node), exported from the package's main entry:
  - `PaneHost`: one per app; it owns Chrome, the keyboard focus, the PC's keyboard and mouse, and the open panes
  - `PageView`: one per open pane: a Chrome page shown on a `HeadlessPane`
  - `HeadlessBrowser`, `HeadlessPage`: Chrome and its pages over CDP (screencast, key and mouse events, bindings)
  - `HeadlessPane`, `CommonPaneInteractions`, `createInputModeButton`, `placementInFrontOfUser`: the Babylon side
  - `PhysicalInputRouter` and the `PhysicalInputSource` events: the PC's keyboard and mouse, from any reader
  - `config/headless-browser-config.js` and `config/inputs-config.js`: an app's
    `"headlessBrowser"` and `"inputs"` settings sections. They import nothing.
  - `keyboard-page.js`: serves the prebuilt keyboard page with Express
  - `hw-inputs/index.js`: the PC's real keyboards and mice, not loaded by the main entry:
    - `openPhysicalInput` opens them through `@kirknock/node-openxr-inputs`, with `DeviceFilter` for the ones to skip
    - `EvdevInputSource` turns their evdev events into `PhysicalInputSource` events
    - `InputOwnership` says whether the panes or the other programs have them, and grabs them
    - `createKeyboardSwitcher` makes a settings file's keyboard switcher (`@kirknock/node-openxr-inputs-layouts`)
    - `LayoutSwitcherSource` gives that switcher's layout to the panes
- `web/` (browser), built to `dist/web` and `dist/keyboard-page`:
  - `web/keyboard.js`: the virtual keyboard page as a React component, and its channel to the app
  - `web/pane-channel.js`: what any page can tell its pane (ready, close, hide, show)

Linux only, Node.js ≥ 24. Puppeteer downloads Chrome on install; set
`PUPPETEER_EXECUTABLE_PATH` to use a Chromium you already have.

## Install

```bash
npm install @kirknock/node-openxr-headless @kirknock/node-openxr-core@^0.3.9 @babylonjs/core@9.33.2 @napi-rs/canvas@1.0.11
```

The peers are shared with the `@kirknock/node-openxr-*` platform packages.
The optional peers are needed only by the parts that use them:
- `express`, for `keyboard-page.js`
- `@kirknock/node-openxr-inputs` and `@kirknock/node-openxr-inputs-layouts`, for `hw-inputs/`
- `react`, `react-dom` and `react-simple-keyboard`, for `web/keyboard.js`

## Panes

```ts
import { CommonPaneInteractions, HeadlessPane, PaneHost, placementInFrontOfUser } from "@kirknock/node-openxr-headless";

const host = await PaneHost.start(xr, new CommonPaneInteractions(), { launch: { leaveSignalsToCaller: true } });
const { position, rotation } = placementInFrontOfUser(xr.baseExperience.camera, { distance: 2.2 });
const pane = new HeadlessPane(scene, { position, rotation, canBeMovedByUser: true, canResizeByUser: true, canAutoResize: true });
const view = await host.open(pane, { url: "https://example.com", width: 1280, height: 800, acceptsKeyboard: true });
// later: await view.navigate(url); await host.close(view); await host[Symbol.asyncDispose]();
```

[docs/headless-panes.md](docs/headless-panes.md) walks through a whole app:
the OpenXR platform, WebXR, the host, opening, reusing and closing panes, and
the PC's keyboard and mouse.

## Web pages

The panes show any URL. Pages written for them can talk to the app through
CDP bindings that every `PageView` adds to its page: `xr_pane_ready`,
`xr_pane` and, on a page opened with `isVirtualKeyboard: true`,
`cdp_keyboard_channel`. In a normal browser the bindings are missing, and the
functions below do nothing, so the same pages open there too.

### The virtual keyboard page

It types into the pane that has keyboard focus. It shows the layout the app
reports (`keyboardLayout`), offers buttons for the layouts in
`keyboardSettings`, and asks the app to switch layout through `onLayoutRequest`.
It has every XKB layout's keys. Use it in either of two ways.

**1. Prebuilt, served by the app (no React in the app).** `dist/keyboard-page`
is a complete page, built for the path `/keyboard`:

```ts
import express from "express";
import { mountKeyboardPage } from "@kirknock/node-openxr-headless/keyboard-page.js";

const web = express();
mountKeyboardPage(web);   // GET /keyboard, and its files under /keyboard/
web.listen(5180, "127.0.0.1");

await host.open(keyboardPane, {
  url: "http://127.0.0.1:5180/keyboard",
  width: 1024,
  height: 400,
  isVirtualKeyboard: true,
  reveal: "page-signal",
});
```

To serve it with something other than Express, use `KEYBOARD_PAGE_ROOT`:
send its `index.html` for `/keyboard`, and its other files under `/keyboard/`.

**2. A component in the app's own React client.** This suits an app that
already builds its pages with Vite or another bundler. The module imports its
own CSS:

```tsx
import { lazy, Suspense } from "react";
const KeyboardPage = lazy(() => import("@kirknock/node-openxr-headless/web/keyboard.js"));

export function App() {
  if (location.pathname === "/keyboard") return <Suspense><KeyboardPage /></Suspense>;
  // … the app's other pages
}
```

The app installs `react`, `react-dom` and `react-simple-keyboard`. It opens
the pane the same way as in way 1, on its own server's `/keyboard`.

### Channels for the app's own pages

```ts
import { closePane, hidePane, showPane, signalPaneReady } from "@kirknock/node-openxr-headless/web/pane-channel.js";

signalPaneReady();   // after the first render: with reveal "page-signal" the pane appears only now
hidePane();          // out of the scene; the page keeps running and can call showPane()
closePane();         // the pane is disposed; the page is reset and kept for the next pane
```

To draw a keyboard of your own, open its pane with `isVirtualKeyboard: true`
and use `sendKey`, `sendLayout`, `onKeyboardLayout`, `requestKeyboardSettings`
and `onKeyboardSettings` from `web/keyboard.js`.

## Development

```bash
npm ci
npm run build          # dist/ (Node), dist/web (components), dist/keyboard-page (the prebuilt page)
npm run lint && npm run typecheck
npm run test:pure      # pane messages, input routing, virtual keyboard messages, input ownership, keyboard switchers, the keyboard layouts
npm run test:browser   # headless Chrome: pane messages, and the built keyboard page (after build)
npm run web:dev        # the keyboard page from Vite with hot reload, on http://localhost:5174/keyboard/
npm run kbd:layouts    # regenerate web/src/keyboard/xkb-layouts.json from the desktop's XKB data
```

Tests run on the `nodexr-test` runner from
[`@kirknock/node-openxr-core`](https://www.npmjs.com/package/@kirknock/node-openxr-core).

## Releasing

Bump `version` in `package.json`, commit, then push a matching tag:

```bash
npm version patch    # or minor / major / prerelease --preid beta
git push --follow-tags
```

The `Release` workflow checks the tag, lints, builds, runs the pure and
browser tests, publishes to npm via trusted publishing (with provenance) and
creates a GitHub release with the tarball attached.

## License

MIT
