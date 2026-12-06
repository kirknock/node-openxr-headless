/**
 * Shows one headless page on one pane and sends it input: the pane's lasers,
 * triggers (left click) and A/X buttons (right click), the PC's keyboard and
 * mouse while the page has the focus, and the virtual keyboard page's keys
 * while it has the keyboard focus. A virtual keyboard page also sees every
 * PC key, focused or not (InputFocus' key observers), to light up its buttons. The image is the page's own size, so
 * pixels are page coordinates.
 *
 * The view owns its pane and its page: it can load another URL, hide (the
 * pane leaves the scene, the page stops its frames but keeps its state) and
 * show again, and closing it disposes the pane and gives the page back to the
 * browser for reuse. If the pane is disposed, or the page closes or crashes,
 * the view closes itself.
 *
 * The page can do the same to its own pane: it calls window.xr_pane with
 * {"type":"close"}, {"type":"hide"} or {"type":"show"} (src/paneMessage.ts).
 * A hidden page keeps running, so it can show itself again.
 *
 * With reveal "page-signal" the pane waits for the page: it stays out of the
 * scene, and no frame reaches it, until the page calls window.xr_pane_ready("ready")
 * (or readyTimeoutMs passes). It then appears with the page's latest frame,
 * so the blank frames Chrome sends while a page loads are never seen. After
 * navigate the pane keeps its last image until the new page calls it again.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { HeadlessBrowser } from "./browser/HeadlessBrowser.js";
import type { HeadlessPage, PageOptions, ViewportSize } from "./browser/HeadlessPage.js";
import type { InputFocus } from "./input/InputFocus.js";
import type { KeyboardLayoutSource, KeyboardSettings, KeyboardStateEvent } from "./input/KeyboardLayout.js";
import { KeyboardController } from "./input/keyboard/KeyboardController.js";
import { parseVirtualKeyboardMessage } from "./input/keyboard/virtualKeyboardMessage.js";
import { parsePaneMessage } from "./paneMessage.js";
import type { ModifierMask } from "./input/modifiers.js";
import { MouseController } from "./input/mouse/MouseController.js";
import type { PhysicalInputTarget } from "./input/physical/PhysicalInputRouter.js";
import type { PhysicalKeyEvent, PhysicalMouseEvent } from "./input/physical/PhysicalInputSource.js";
import type { HeadlessPane } from "./pane/HeadlessPane.js";

/** When a pane first shows its page: at once, or when the page says it is ready. */
export type PaneReveal = "immediately" | "page-signal";

export interface PageViewOptions extends PageOptions, ViewportSize {
  url: string;
  /** Default "immediately": the pane shows Chrome's frames from the start, blank ones included. */
  reveal?: PaneReveal;
  /** With "page-signal": show anyway after this long without the signal, and log it (default 5000 ms). */
  readyTimeoutMs?: number;
  /** The virtual keyboard page asked for this keyboard layout (its sendLayout); without it the request is logged and dropped. */
  onLayoutRequest?: (layout: string) => void;
  /** The keyboard layout, shown by a virtual keyboard page: told when it signals it is ready and on every change. */
  keyboardLayout?: KeyboardLayoutSource;
  /** The settings a virtual keyboard page asks for (layouts to offer, the default one); without them it keeps its own. */
  keyboardSettings?: KeyboardSettings;
}

export interface PageViewCloseOptions {
  /** Give the page back to the browser for reuse (default true); false closes it. */
  keepPage?: boolean;
}

const log = logger("pane");

/** After the page's signal, how long to wait for a frame drawn after it before showing the latest one. */
const FRAME_AFTER_SIGNAL_MS = 250;
const DEFAULT_READY_TIMEOUT_MS = 5000;

export class PageView implements PhysicalInputTarget, AsyncDisposable {
  readonly keyboard: KeyboardController;
  readonly mouse: MouseController;
  /** Settles once the view has closed, whatever closed it. */
  readonly closed: Promise<void>;
  private readonly subscriptions = new DisposableStack();
  private readonly markClosed: () => void;
  private disposed = false;
  private hidden = false;
  private currentUrl: string;
  private readonly reveal: PaneReveal;
  private readonly readyTimeoutMs: number;
  /** Whether the page has been shown since it last started loading; frames reach the pane only then. */
  private revealed = true;
  private readyState = Promise.withResolvers<void>();
  /** The newest frame held back while waiting, and the count of frames that came. */
  private heldFrame: string | null = null;
  private framesHeld = 0;
  private waitStarted = 0;
  private readyTimer: NodeJS.Timeout | undefined;
  /** holdFrames calls not yet released: frames wait, the pane keeps its image. */
  private holds = 0;
  private frameWhileHeld: string | null = null;

  /**
   * Opens a page on the pane, a released one if the browser keeps any. The
   * pane takes frames before the page loads, so a slow or failed load still
   * shows what Chrome shows; a failed load is logged, not thrown. The view
   * owns the pane from here on.
   */
  static async open(
    browser: HeadlessBrowser,
    focus: InputFocus<PageView>,
    pane: HeadlessPane,
    options: PageViewOptions,
  ): Promise<PageView> {
    const view = new PageView(browser, await browser.acquirePage(options), pane, focus, options);
    view.page
      .open(options.url, { width: options.width, height: options.height, onFrame: view.showFrame })
      .catch((err: unknown) => view.warnUnlessClosed(`opening ${options.url} failed:`, err));
    return view;
  }

  private constructor(
    private readonly browser: HeadlessBrowser,
    readonly page: HeadlessPage,
    readonly pane: HeadlessPane,
    private readonly focus: InputFocus<PageView>,
    options: PageViewOptions,
  ) {
    this.currentUrl = options.url;
    this.reveal = options.reveal ?? "immediately";
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.closed = promise;
    this.markClosed = resolve;
    this.keyboard = new KeyboardController(page);
    this.mouse = new MouseController(page, pane, {
      activated: () => focus.pointAt(this),
      // A left press (the trigger or the PC mouse) on a page that takes keyboard input gives it the
      // focus. A right click, or any press on a page that doesn't (the virtual keyboard), leaves it.
      pressed: (button) => {
        if (button === "left" && page.acceptsKeyboard) focus.focusKeyboard(this);
      },
      modifiers: () => focus.modifiers.mask,
    });

    const buttons = pane.onControllerButtonObservable.add(({ button, state, x, y }) => this.mouse.controllerButton(button, state, x, y));
    const pointer = pane.onControllerPointerObservable.add(({ x, y }) => this.mouse.pointTo(x, y));
    const paneGone = pane.imageMesh.onDisposeObservable.addOnce(() => void this.close());
    this.subscriptions.defer(() => {
      pane.onControllerButtonObservable.remove(buttons);
      pane.onControllerPointerObservable.remove(pointer);
      pane.imageMesh.onDisposeObservable.remove(paneGone);
    });
    const keyboardMessage = (payload: string): void => {
      const message = parseVirtualKeyboardMessage(payload);
      if (message === null) {
        log.warn(`${this.currentUrl}: a layout message without a layout: ${payload}`);
        return;
      }
      if (message.type === "key") {
        this.focus.keyboard?.keyboard.virtualKey(payload);
        return;
      }
      if (message.type === "settings") {
        if (options.keyboardSettings === undefined) log.warn(`${this.currentUrl}: asks for keyboard settings, but there are none`);
        else {
          log.info(`${this.currentUrl}: asks for keyboard settings: ${JSON.stringify(options.keyboardSettings)}`);
          page.showKeyboardSettings(options.keyboardSettings);
        }
        return;
      }
      log.info(`${this.currentUrl}: asks for keyboard layout ${message.layout}`);
      if (options.onLayoutRequest === undefined) log.warn("no one takes layout requests: dropped");
      else options.onLayoutRequest(message.layout);
    };
    const pageGone = (): void => {
      log.info(`${this.currentUrl}: the page closed`);
      void this.close({ keepPage: false });
    };
    const pageReady = (): void => void this.pageSignalled();
    // The page about its own pane: closing gives the page back to the browser for reuse.
    const paneMessage = (payload: string): void => {
      const message = parsePaneMessage(payload);
      if (message === null) {
        log.warn(`${this.currentUrl}: not a pane message: ${payload}`);
        return;
      }
      log.info(`${this.currentUrl}: asks to ${message.type} its pane`);
      if (message.type === "close") void this.close();
      else if (message.type === "hide") void this.hide();
      else void this.show();
    };
    page.on("keyboard-message", keyboardMessage);
    page.on("close", pageGone);
    page.on("page-ready", pageReady);
    page.on("pane-message", paneMessage);
    this.subscriptions.defer(() => {
      page.off("keyboard-message", keyboardMessage);
      page.off("close", pageGone);
      page.off("page-ready", pageReady);
      page.off("pane-message", paneMessage);
      clearTimeout(this.readyTimer);
    });

    // The virtual keyboard page sees the PC's keys too, to light up its buttons,
    // and shows the keyboard layout: told once it is ready (after each load), then on every change.
    if (page.isVirtualKeyboard) {
      focus.addKeyObserver(this);
      const source = options.keyboardLayout;
      if (source !== undefined) {
        const showLayout = (): void => {
          if (source.layout !== null) page.showKeyboardLayout(source.layout);
        };
        const layoutChanged = (event: KeyboardStateEvent): void => page.showKeyboardLayout(event.layout);
        page.on("page-ready", showLayout);
        source.on("state", layoutChanged);
        this.subscriptions.defer(() => {
          page.off("page-ready", showLayout);
          source.off("state", layoutChanged);
        });
      }
    }

    if (this.reveal === "page-signal") {
      pane.hide();
      this.waitForPage();
    } else {
      this.readyState.resolve();
    }
  }

  /**
   * Settles once the page shows on the pane: at once with reveal
   * "immediately"; with "page-signal" when the page calls xr_pane_ready (or
   * the timeout passes), again after each navigate.
   */
  get ready(): Promise<void> {
    return this.readyState.promise;
  }

  /** The URL last opened or navigated to. */
  get url(): string {
    return this.currentUrl;
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  get isClosed(): boolean {
    return this.disposed;
  }

  /**
   * Loads another URL on the same page, optionally at another viewport size
   * (the pane follows the frames' size if it auto-resizes). Keys held on the
   * old page are released first. Resolves once loaded; a failed load is
   * logged, not thrown.
   */
  async navigate(url: string, size?: ViewportSize): Promise<void> {
    if (this.disposed) return;
    this.currentUrl = url;
    this.keyboard.releaseAll();
    this.pane.hideCursor();
    // The pane keeps its last image until the new page says it is ready.
    if (this.reveal === "page-signal") this.waitForPage();
    try {
      if (size !== undefined) await this.page.setViewport(size);
      await this.page.navigate(url);
    } catch (err) {
      this.warnUnlessClosed(`opening ${url} failed:`, err);
    }
  }

  /**
   * Takes the pane out of the scene and stops the page's frames; the page
   * keeps running with its state. It loses the keyboard and the PC's mouse,
   * with its held keys released.
   */
  async hide(): Promise<void> {
    if (this.disposed || this.hidden) return;
    this.hidden = true;
    this.keyboard.releaseAll();
    this.focus.forget(this);
    this.pane.hide();
    await this.page.stopScreencast();
  }

  /** Brings back a hidden pane, and the page's frames. */
  async show(): Promise<void> {
    if (this.disposed || !this.hidden) return;
    this.hidden = false;
    if (this.page.isVirtualKeyboard) this.focus.addKeyObserver(this);
    if (this.revealed) this.pane.show();
    await this.page.startScreencast(this.showFrame);
  }

  physicalKey(event: PhysicalKeyEvent): void {
    if (!this.disposed) this.keyboard.physicalKey(event);
  }

  physicalMouse(event: PhysicalMouseEvent, modifiers: ModifierMask): void {
    if (!this.disposed) this.mouse.physical(event, modifiers);
  }

  releaseKeys(): void {
    if (!this.disposed) this.keyboard.releaseAll();
  }

  hideCursor(): void {
    if (!this.disposed) this.pane.hideCursor();
  }

  /**
   * Stops taking input, disposes the pane and gives the page back to the
   * browser, which resets it for reuse (or closes it, with keepPage false).
   */
  async close({ keepPage = true }: PageViewCloseOptions = {}): Promise<void> {
    if (this.disposed) return;
    this.keyboard.releaseAll();
    this.disposed = true;
    this.subscriptions.dispose();
    this.focus.forget(this);
    this.pane.dispose();
    try {
      await this.browser.releasePage(this.page, { keep: keepPage });
    } catch (err) {
      log.warn(`${this.currentUrl}: giving back the page failed:`, err);
    } finally {
      this.markClosed();
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  /**
   * Keeps the pane's current image until released: the page runs on, its
   * newest frame is shown on release. For a still scene (a 360° photo).
   */
  holdFrames(): Disposable {
    this.holds++;
    let released = false;
    return {
      [Symbol.dispose]: () => {
        if (released) return;
        released = true;
        if (--this.holds > 0) return;
        const frame = this.frameWhileHeld;
        this.frameWhileHeld = null;
        if (frame !== null) void this.showFrame(frame).catch((err: unknown) => this.warnUnlessClosed("showing a held frame failed:", err));
      },
    };
  }

  private readonly showFrame = async (png: string): Promise<void> => {
    if (this.disposed || this.hidden) return;
    if (this.holds > 0) {
      this.frameWhileHeld = png;
      return;
    }
    if (!this.revealed) {
      this.heldFrame = png;
      this.framesHeld++;
      return;
    }
    await this.pane.setImage(png);
  };

  /** Holds the page's frames back until it signals, or the timeout passes. */
  private waitForPage(): void {
    clearTimeout(this.readyTimer);
    if (this.revealed) this.readyState = Promise.withResolvers<void>();
    this.revealed = false;
    this.heldFrame = null;
    this.framesHeld = 0;
    this.waitStarted = performance.now();
    this.readyTimer = setTimeout(() => {
      log.warn(`${this.currentUrl}: no xr_pane_ready from the page in ${this.readyTimeoutMs} ms: showing it anyway`);
      void this.revealPage("timeout");
    }, this.readyTimeoutMs);
  }

  /** The page called xr_pane_ready: show it with a frame drawn after the call, if one comes soon. */
  private async pageSignalled(): Promise<void> {
    if (this.revealed || this.disposed) return;
    const framesBefore = this.framesHeld;
    const deadline = performance.now() + FRAME_AFTER_SIGNAL_MS;
    while (this.framesHeld === framesBefore && performance.now() < deadline && !this.revealed) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await this.revealPage("page signal");
  }

  private async revealPage(reason: string): Promise<void> {
    if (this.revealed || this.disposed) return;
    this.revealed = true;
    clearTimeout(this.readyTimer);
    const frame = this.heldFrame;
    this.heldFrame = null;
    log.info(`${this.currentUrl}: shown after the ${reason} in ${Math.round(performance.now() - this.waitStarted)} ms (${this.framesHeld} frame(s) held back)`);
    if (frame !== null) await this.pane.setImage(frame).catch((err: unknown) => this.warnUnlessClosed("showing the held frame failed:", err));
    if (!this.hidden && !this.disposed) this.pane.show();
    this.readyState.resolve();
  }

  private warnUnlessClosed(message: string, err: unknown): void {
    if (!this.disposed) log.warn(message, err);
  }
}
