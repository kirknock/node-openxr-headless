# Headless browser panes in your own WebXR app

This guide adds web pages to a new Babylon.js WebXR app that runs on OpenXR
from Node.js. A headless Chrome renders the pages and Babylon shows them as
panes in VR. It walks through:
1. setting up a `PaneHost`
2. opening a first pane on a URL
3. loading another URL in that pane
4. closing it and having a new pane reuse its Chrome page
5. shutting down cleanly

The panes come from `@kirknock/node-openxr-headless`. For the pages they
show, the package also has a virtual keyboard page, and the browser-side
channels any page can use (see the README's "Web pages").

## How the pieces fit

```
PaneHost              one per app: Chrome, the keyboard focus, the PC's keyboard and mouse, the open panes
 └─ PageView          one per open pane: a Chrome page shown on a HeadlessPane, with its input
     ├─ HeadlessPage  the Chrome page (CDP: screencast frames, key and mouse events)
     └─ HeadlessPane  the Babylon mesh: the page image, a grab bar, the cursor mark
```

- **Ownership:** you make a `HeadlessPane` and hand it to `host.open(pane, { url, … })`, which
  returns a `PageView`. From then on the host owns the pane.
- **Closing:** closing the view disposes the pane and gives the Chrome page
  back to the browser. The browser resets the page to `about:blank` and keeps
  up to two such pages, so the next `open` reuses one instead of starting a
  new Chrome window.
- **Reuse:** in this design the *page* is reused, not the pane. To keep the
  same pane, call `view.navigate(url)` instead of closing it.

## 1. Requirements

- **Platform:** Linux and Node.js 24 or newer, with an OpenXR runtime
  (Monado, or WiVRn for a headset).
- **TypeScript:** 5.9, with `"module": "nodenext"`. The code uses `using`,
  `DisposableStack` and `Promise.withResolvers`.
- **Chrome:** Puppeteer downloads Chrome on `npm install`. To use a Chromium
  you already have, set `PUPPETEER_EXECUTABLE_PATH`.

```bash
npm install @babylonjs/core@9.33.2 @babylonjs/loaders@9.33.2 \
  @kirknock/node-openxr-core@0.3.9 @kirknock/node-openxr-webgl@0.3.9 \
  @kirknock/node-openxr-babylonjs@0.3.9 @napi-rs/canvas@1.0.11 \
  @kirknock/node-openxr-headless@0.3.7
npm install -D typescript@5.9 @types/node@24 tsx
```

To send the PC's keyboard and mouse to the panes as well, also install
`@kirknock/node-openxr-inputs` (see section 9). The panes themselves
don't need it.

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "lib": ["ES2023", "ES2024.Promise", "ESNext.Disposable"],
    "strict": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src"]
}
```

Add `"type": "module"` to `package.json`.

## 2. The project

Everything you need is exported from the package's main entry,
`@kirknock/node-openxr-headless`. The settings sections that go with it are
`@kirknock/node-openxr-headless/config/headless-browser-config.js` and
`…/config/inputs-config.js`; they import nothing, so a config module can load
them before the platform. For the PC's keyboard and mouse (section 9), copy
`src/inputs/` from xr-headless-browser-app, and install
`@kirknock/node-openxr-inputs-layouts` (the keyboard layout switchers `src/inputs/` makes).

```
src/
  inputs/     (copied, optional: the PC's keyboard and mouse)
  main.ts     the Node entry point: the OpenXR platform, then the app
  app.ts      the scene, WebXR and the panes
```

## 3. The entry point: the OpenXR platform first

The node-openxr platform supplies what a browser would: `navigator.xr`, a
canvas, `document`, and `createImageBitmap`, which the panes use to decode
frames. Babylon has to see these globals when it loads, so import the app
only after the platform has started.

```ts
// src/main.ts
import { startNodeXR } from "@kirknock/node-openxr-webgl/platform.js";

const platform = await startNodeXR();
// Babylon must see the platform's globals: import the app only now.
const { startApp } = await import("./app.js");
const app = await startApp(platform.canvas);

await platform.run(0);  // frames to run; 0 runs until the session ends (Ctrl+C)
await app.shutdown();   // the panes, then Chrome
await platform.shutdown();
process.exit(0);
```

## 4. Set up WebXR and the PaneHost

Use `setupXr` from `@kirknock/node-openxr-babylonjs`. It creates the
`WebXRDefaultExperience` the way the panes need it and enters the session.
If you write your own setup instead, copy these parts of it:
- `pointerSelectionOptions: { enablePointerSelectionOnAllControllers: true }`:
  each hand gets its own laser. Without it, the inactive controller keeps
  reporting the last mesh it pointed at.
- The side-effect imports of `@babylonjs/core/Maths/math.color.js` and
  `math.vector.js`. Without them, Babylon 9.33 crashes the first time a
  controller comes within 10 cm of a pane's grab bar.
- `await xr.baseExperience.enterXRAsync(...)`. `CreateAsync` alone does not
  start a session, so no XR frame ever comes and no pane opens.

```ts
// src/app.ts
import { MeshBuilder, Scene, type WebXRDefaultExperience } from "@babylonjs/core";
import { createEngine, type Canvas } from "@kirknock/node-openxr-babylonjs/create-engine.js";
import { setupXr } from "@kirknock/node-openxr-babylonjs/xr.js";
import { CommonPaneInteractions, HeadlessPane, PaneHost, placementInFrontOfUser, type PageView } from "@kirknock/node-openxr-headless";

export async function startApp(canvas: Canvas): Promise<{ shutdown(): Promise<void> }> {
  const engine = await createEngine(canvas, "webgl2");
  const scene = new Scene(engine);
  scene.createDefaultLight();
  const floor = MeshBuilder.CreateGround("floor", { width: 20, height: 20 }, scene);

  // Enters immersive VR (or AR) with a laser on every controller, which the panes need.
  const { xr } = await setupXr(scene, floor);

  // One host for the app: one headless Chrome, the keyboard focus, the page pool.
  const host = await PaneHost.start(xr, new CommonPaneInteractions(), {
    launch: { leaveSignalsToCaller: true },
  });

  // Panes go in front of the user, so wait for the first XR frame: the head pose is known then.
  xr.baseExperience.sessionManager.onXRFrameObservable.addOnce(() => {
    void showDemo(scene, xr, host).catch((err: unknown) => console.warn("[panes]", err));
  });

  engine.runRenderLoop(() => scene.render());
  return { shutdown: () => host[Symbol.asyncDispose]() };
}
```

`PaneHost.start(xr, interactions, options)` takes three arguments:

- **`xr`** is the `WebXRDefaultExperience`. The host uses its controllers and
  lasers.
- **`interactions`** holds the thumbstick settings for every pane (see
  "Controls" below). Make one instance per app.
- **`options`:**
  - **`launch`:** Chrome's launch options.
    - `leaveSignalsToCaller: true` stops Puppeteer from installing its own
      Ctrl+C handler, which would kill Chrome before the OpenXR session has
      ended.
    - `maxIdlePages` (default 2) is how many released pages are kept.
    - `executablePath` chooses the Chrome binary. `bundledExecutablePath` is
      one your package ships, used if it exists and neither `executablePath`
      nor `PUPPETEER_EXECUTABLE_PATH` is set.
  - **`physicalInput` and `onInterrupt`** (optional): the PC's keyboard and
    mouse. See section 9.
  - **`keyboardLayout`** (optional): the keyboard layout, as a
    `KeyboardLayoutSource` (its `layout` and a `"state"` event for each
    change). The host keeps it in `focus.layout` for every pane, with or
    without `physicalInput`. xr-headless-browser-app's `LayoutSwitcherSource` makes one
    from a `@kirknock/node-openxr-inputs-layouts` layout switcher.
  - **`onLayoutRequest`** (optional): called when a virtual keyboard page
    asks for a layout (`sendLayout` in its `cdpChannel.ts`). Pass it on to
    your layout switcher's `notifyLayoutChanged`.

## 5. Open the first pane on a URL

```ts
/** A movable pane ahead of the user, for a page of width x height CSS pixels. */
function newPane(scene: Scene, xr: WebXRDefaultExperience, width: number, height: number, offsetX = 0): HeadlessPane {
  const { position, rotation } = placementInFrontOfUser(xr.baseExperience.camera, { offsetX, offsetY: 0.3 });
  const pane = new HeadlessPane(scene, {
    canBeMovedByUser: true,   // a grab bar below the pane
    canResizeByUser: false,   // corner handles
    canAutoResize: true,      // the pane takes the size of the page's frames
    position,
    rotation,
    widthInPixels: width,     // 1600 px per metre by default (pixelsPerMeter)
    heightInPixels: height,
  });
  pane.show();
  return pane;
}

async function showDemo(scene: Scene, xr: WebXRDefaultExperience, host: PaneHost): Promise<void> {
  const first: PageView = await host.open(newPane(scene, xr, 1280, 800), {
    url: "https://example.com/",
    width: 1280,           // the page's viewport in CSS pixels
    height: 800,
    acceptsKeyboard: true, // a trigger click gives this page the keyboard
  });
  // ...continued in sections 6 and 7
}
```

- **What `open` does:**
  - It connects the controllers to the pane.
  - It takes a Chrome page, a released one if any are kept, or else a new
    window.
  - It starts the page's screencast and loads the URL.
- **When it resolves:** before the page has finished loading. The pane shows
  whatever Chrome renders, and a failed load is logged, not thrown.
- **If no page can be had:** `open` disposes the pane and throws.
- **Sizes:** pass the same `width` and `height` to the pane and to the page.
  With `canAutoResize`, the pane follows the size of the frames anyway.
- **Page options:**
  - `acceptsKeyboard` (default false): a left click (the trigger) on the page
    gives it keyboard focus.
  - `isVirtualKeyboard` (default false): the page is an on-screen keyboard. It
    sends keys through a `window.cdp_keyboard_channel(json)` binding, and they
    go to the page with keyboard focus. The package's keyboard page is
    one (README, "Web pages").
  - `reveal` (default `"immediately"`): with `"page-signal"`, the pane stays
    out of the scene, and gets no frames, until the page calls
    `window.xr_pane_ready("ready")`. The binding needs exactly one string
    argument; any string will do. Chrome's blank loading frames are never
    seen this way. After `readyTimeoutMs` (default 5000) without the call,
    the pane is shown anyway, with a log line. After `navigate`, the pane
    keeps its last image until the new page calls it, and `view.ready`
    settles each time. The keyboard page calls it two animation frames
    after React's first render (`signalPaneReady` in `web/pane-channel.js`).
- **The page and its own pane:** every page has a `window.xr_pane(json)`
  binding, keyboard page or not. `{"type":"hide"}` and `{"type":"show"}` do
  what `view.hide()` and `view.show()` do; a hidden page keeps running, so it
  can show itself again. `{"type":"close"}` does what `host.close(view)` does:
  the pane is disposed and the page is reset and kept for the next pane.
  Anything else is logged and ignored. The package's `web/pane-channel.js` has
  `closePane()`, `hidePane()` and `showPane()`; xr-headless-browser-app's `/test` page uses them.

## 6. Load another URL in the same pane

```ts
  await first.navigate("https://www.wikipedia.org/", { width: 1024, height: 768 });
```

- **What stays:** the pane, its position and its Chrome page.
- **Size:** the second argument is optional and sets a new viewport. With
  `canAutoResize`, the pane resizes to match.
- **Keys:** any keys still held down on the old page are released first.
- **Failures:** `navigate` resolves once the page has loaded. A failed load
  is logged, not thrown.
- **`first.url`** is the URL most recently opened or loaded.

### Hide a pane without closing it

```ts
  await first.hide(); // out of the scene, no frames, loses keyboard and mouse focus
  await first.show(); // back, frames resume
```

The page keeps running while hidden, with its DOM, scroll position and
form contents intact. Showing it again is instant.

## 7. Close the pane, and reuse its page for another URL

```ts
  await host.close(first);   // the same as: await first.close()
  console.log(host.browser.idlePageCount); // 1: Chrome keeps the page

  const second = await host.open(newPane(scene, xr, 800, 600, 0.5), {
    url: "https://example.org/",
    width: 800,
    height: 600,
  });
  // second.page is first's Chrome page, set to its new role and URL.
```

- **Closing:**
  - Releases held keys and drops the keyboard and mouse focus.
  - Disposes the pane, which takes its meshes and texture out of the scene.
  - Hands the page back to Chrome, which stops its screencast, resets its
    role and loads `about:blank`.
- **Reopening:** the next `open` takes that page, applies the new
  `acceptsKeyboard` and `isVirtualKeyboard` (adding or removing the keyboard
  binding), and loads the new URL. No new Chrome window starts.
- **To close the page for real:** `view.close({ keepPage: false })`.
- **Closing from elsewhere:** if you dispose a view's pane directly, the view
  closes itself. If its page crashes or Chrome closes it, the view closes
  itself and its pane goes with it. `await view.closed` settles in every case,
  and `view.isClosed` tells you afterwards.

## 8. Close all panes, and shut down

```ts
await host.closeAll();               // every pane closed; Chrome keeps their pages for the next ones
await host[Symbol.asyncDispose]();   // every pane, the PC input, then Chrome
```

- **Shutdown:** dispose the host before `platform.shutdown()`, as in section 3.
  Chrome gets 5 s to close, and is killed if it hasn't.
- **Open panes:** `host.views` lists them, in the order they opened.
- **If Chrome itself dies:** the host closes every view, and with them their
  panes.
- **Scoped use:** `await using host = await PaneHost.start(...)` disposes the
  host at the end of the block.

## 9. Optional: the PC's keyboard and mouse

xr-headless-browser-app's `src/inputs/` reads the keyboards and mice with `@kirknock/node-openxr-inputs`
and turns their evdev events into the neutral events the panes take
(`PhysicalInputSource`: keys by DOM code, CDP mouse buttons, wheel detents).

```ts
import { openPhysicalInput } from "./inputs/index.js";

// Reads /dev/input: needs permission (see node-openxr-inputs' README); null if it can't.
const input = await openPhysicalInput({ grab: false });
const host = await PaneHost.start(xr, new CommonPaneInteractions(), {
  launch: { leaveSignalsToCaller: true },
  physicalInput: input?.source,
  // Who has the devices: while the other programs do, the panes ignore them, and a page
  // taking the keyboard focus takes them back.
  physicalInputOwner: input?.ownership,
  // With grab: true the terminal gets no keys, so make Ctrl+C end the app:
  // onInterrupt: () => process.kill(process.pid, "SIGINT"),
});
// A laser button that shows and switches the owner, beside a pane's grab bar:
// if (input !== null) pane.attach(createInputModeButton(scene, xr, input.ownership).mesh, INPUT_MODE_BUTTON_WIDTH);
// at the end: await host[Symbol.asyncDispose](); await input?.close();
```

Any other source of keys and mouse events works too: anything with `on` and
`off` for `"key"` and `"mouse"` events in those shapes, such as an
`EventEmitter` in a test, or your own reader.

- **Keys** go to the page with keyboard focus.
- **The mouse** drives the pane that a laser last moved over or clicked.
- **The cursor:** a mark on the pane shows where the mouse is, because the
  screencast doesn't include a cursor.

## Controls in VR

Each pane gets these from `host.open`:

| Input | With the laser on… | Does |
| --- | --- | --- |
| Trigger | the page | left click; gives keyboard focus to a page that takes keyboard input |
| A or X | the page | right click |
| Trigger held | the grab bar | moves the pane |
| Trigger held | a corner handle | resizes the pane, keeping its centre (sides 0.1 m to 5 m) |
| Thumbstick held down / up | the grab bar | the pane comes closer / goes farther, along the laser line, until released |
| Thumbstick left / right | the grab bar | the pane gets smaller / bigger, one step per push |
| Trigger | the input button (if attached) | hands the PC's keyboard and mouse to the other programs, or back to the panes |

The settings are in `CommonPaneInteractions`:
- `thumbDownPercentile` (0.1), `thumbUpPercentile` (0.05) and
  `thumbStepSeconds` (0.2): how fast held down and up move the pane
- `scaleDown` (0.1) and `scaleUp` (0.05): how much one push left or right
  resizes it
- `minDistance` (0.3 m) and `maxDistance` (10 m): how close and how far a pane
  can go

Pass any of them to its constructor, for example
`new CommonPaneInteractions({ thumbStepSeconds: 0.5 })`.

## Run it

```bash
monado-service &   # or start WiVRn and connect the headset
XR_RUNTIME_JSON=/usr/share/openxr/1/openxr_monado.json npx tsx src/main.ts
```

## Common problems

- **No pane appears:**
  - Check that the session started (`[main] entered immersive-vr` in the log).
    A `WebXRDefaultExperience` that never calls `enterXRAsync` gets no XR
    frames.
  - Make sure the panes are created inside `onXRFrameObservable`.
- **The laser on the second controller acts on the wrong pane:**
  `enablePointerSelectionOnAllControllers` is missing.
- **Chrome is left running after Ctrl+C:** `leaveSignalsToCaller` is missing,
  or the host isn't disposed before the process exits.
- **The page is blank:** Chrome couldn't load the URL. Check the `[pane]`
  warnings, and remember that Chrome resolves `localhost` on the machine
  running the app.
- **The thumbstick teleports instead of moving the pane:** the laser has to be
  on the grab bar when the push begins. A push that starts on the page goes to
  teleportation.
