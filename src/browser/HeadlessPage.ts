import { EventEmitter } from "node:events";
import { logger } from "@kirknock/node-openxr-core/log.js";
import type { CDPSession, Page, Protocol } from "puppeteer";
import { TaskQueue } from "./TaskQueue.js";

export interface PageOptions {
  /** A click on the page gives it keyboard focus: it gets what keyboard pages send (default false). */
  acceptsKeyboard?: boolean;
  /** The page is a virtual keyboard: it sends through the 'cdp_keyboard_channel' binding (default false). */
  isVirtualKeyboard?: boolean;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/**
 * Called each time the page's rendered output changes, with the frame as a
 * base64 PNG. The next frame is not requested until the returned promise
 * settles, so a slow handler slows the frame rate instead of queueing frames.
 */
export type FrameHandler = (png: string) => Promise<void>;

export interface OpenOptions extends ViewportSize {
  onFrame: FrameHandler;
}

export interface PageEvents {
  /** A virtual keyboard page sent a key (its cdp_keyboard_channel payload). */
  "keyboard-message": [payload: string];
  /** The page called window.xr_pane_ready(string): it says it has drawn what it should first show. */
  "page-ready": [];
  /** The page called window.xr_pane(string) about its own pane: close, hide or show (src/paneMessage.ts). */
  "pane-message": [payload: string];
  /** The page is closing, or Chrome closed it or it crashed: drop any reference to it. */
  close: [];
}

const KEYBOARD_BINDING = "cdp_keyboard_channel";
/**
 * Any page may call it, once it has drawn what should first be shown (PageView's
 * reveal "page-signal"). Like every CDP binding it takes exactly one string
 * (any: it is ignored); called without one, it throws in the page.
 */
const READY_BINDING = "xr_pane_ready";
/** Any page may call it to close, hide or show its own pane: a JSON message (src/paneMessage.ts). */
const PANE_BINDING = "xr_pane";
/** How long close() waits for Chrome to close the page. */
const CLOSE_TIMEOUT_MS = 5000;
const log = logger("pane");
const browserLog = logger("browser");

/**
 * One Chrome page over CDP: its screencast, input events at the DevTools
 * level, and what a virtual keyboard page sends, announced as events.
 *
 * The screencast, the URL and the role (acceptsKeyboard, isVirtualKeyboard)
 * can each change while the page lives, and reset() takes it back to a blank
 * page with no screencast, so the browser can hand it out again.
 */
export class HeadlessPage extends EventEmitter<PageEvents> implements AsyncDisposable {
  private readonly queue = new TaskQueue();
  private role: Required<PageOptions>;
  private screencast: CDPSession | null = null;
  /** The session input events and the keyboard binding go through, made on first use. */
  private controlSession: Promise<CDPSession> | null = null;
  private bindingAdded = false;
  /** Set on close: what is still queued is dropped, and its failures are no failures. */
  private closed = false;

  constructor(private readonly page: Page, options: PageOptions = {}) {
    super();
    this.role = { acceptsKeyboard: options.acceptsKeyboard ?? false, isVirtualKeyboard: options.isVirtualKeyboard ?? false };
    // Chrome closed the page (window.close(), the browser going) or its renderer crashed.
    page.once("close", () => this.markClosed());
    page.once("error", (err) => {
      if (this.closed) return;
      browserLog.warn("a page crashed:", err);
      void this.close();
    });
    // Before any navigation, so every document the page loads has window.xr_pane_ready and window.xr_pane.
    this.run(() => this.addPaneBindings()).catch((err: unknown) => this.warn("adding the pane bindings failed:", err));
    if (this.role.isVirtualKeyboard) this.queue.run(() => this.applyBinding()).catch((err: unknown) => this.warn("adding the keyboard binding failed:", err));
  }

  get acceptsKeyboard(): boolean {
    return this.role.acceptsKeyboard;
  }

  get isVirtualKeyboard(): boolean {
    return this.role.isVirtualKeyboard;
  }

  /** Whether the page has closed: everything sent to it now is dropped. */
  get isClosed(): boolean {
    return this.closed;
  }

  /** The Puppeteer page, for tests and tools. */
  get puppeteerPage(): Page {
    return this.page;
  }

  /**
   * Brings the page to the front, sizes it, starts its screencast and loads
   * the URL, after anything already queued. Chrome only produces screen
   * updates for the foreground page.
   */
  async open(url: string, options: OpenOptions): Promise<void> {
    await Promise.all([this.run(() => this.page.bringToFront()), this.setViewport(options), this.startScreencast(options.onFrame), this.navigate(url)]);
  }

  /** Loads another URL, after anything already queued. The screencast and the role stay. */
  navigate(url: string): Promise<void> {
    return this.run(async () => {
      await this.page.goto(url);
    });
  }

  /** Sets the viewport in CSS pixels; the screencast's frames take this size. */
  setViewport(size: ViewportSize): Promise<void> {
    return this.run(() => this.page.setViewport({ width: size.width, height: size.height }));
  }

  /** Starts sending frames to onFrame, replacing any screencast already running. */
  startScreencast(onFrame: FrameHandler): Promise<void> {
    return this.run(async () => {
      await this.endScreencast();
      const session = await this.page.createCDPSession();
      this.screencast = session;
      session.on("Page.screencastFrame", (frame) => void this.handleFrame(session, frame, onFrame));
      await session.send("Page.startScreencast", { format: "png" });
    });
  }

  /** Stops the frames; the page keeps running. */
  stopScreencast(): Promise<void> {
    return this.run(() => this.endScreencast());
  }

  /** Changes what the page is for: whether it takes keyboard focus, and whether it is a virtual keyboard. */
  setRole(options: PageOptions): Promise<void> {
    this.role = { acceptsKeyboard: options.acceptsKeyboard ?? false, isVirtualKeyboard: options.isVirtualKeyboard ?? false };
    return this.run(() => this.applyBinding());
  }

  /**
   * Back to how a new page starts: no screencast, about:blank and the default
   * role, after what is already queued. Listeners stay with whoever added them.
   */
  reset(): Promise<void> {
    return this.run(async () => {
      await this.endScreencast();
      this.role = { acceptsKeyboard: false, isVirtualKeyboard: false };
      await this.applyBinding();
      await this.page.goto("about:blank");
    });
  }

  /**
   * Queues input to send in order with everything else queued; dropped if the
   * page has closed by its turn. A failure is logged with describe()'s text.
   */
  enqueue(task: () => Promise<void>, describe: () => string): void {
    this.run(task).catch((err: unknown) => this.warn(describe(), err));
  }

  /** Settles once everything queued so far has. */
  idle(): Promise<void> {
    return this.queue.idle();
  }

  /** CDP Input.dispatchKeyEvent; call it from an enqueued task, so keys reach the page in order. */
  async dispatchKeyEvent(params: Protocol.Input.DispatchKeyEventRequest): Promise<void> {
    await (await this.control()).send("Input.dispatchKeyEvent", params);
  }

  /** CDP Input.dispatchMouseEvent; call it from an enqueued task, like dispatchKeyEvent. */
  async dispatchMouseEvent(params: Protocol.Input.DispatchMouseEventRequest): Promise<void> {
    await (await this.control()).send("Input.dispatchMouseEvent", params);
  }

  /**
   * Tells a virtual keyboard page which keyboard layout is selected (an XKB
   * name), after what is already queued: the page's onKeyboardLayout
   * (web/src/keyboard/cdpChannel.ts) hears it. A page that
   * doesn't listen ignores it; a failure (the page navigating) is logged.
   */
  showKeyboardLayout(layout: string): void {
    this.enqueue(
      async () => {
        // A string, as this project's Node code has no DOM types; JSON.stringify quotes the name safely.
        await this.page.evaluate(`window.dispatchEvent(new CustomEvent("xr-keyboard-layout", { detail: ${JSON.stringify(layout)} }))`);
      },
      () => `telling the page the keyboard layout ${layout} failed:`,
    );
  }

  /**
   * Answers a virtual keyboard page's request for its settings, after what is
   * already queued: the page's onKeyboardSettings (cdpChannel.ts) hears them.
   */
  showKeyboardSettings(settings: object): void {
    this.enqueue(
      async () => {
        await this.page.evaluate(`window.dispatchEvent(new CustomEvent("xr-keyboard-settings", { detail: ${JSON.stringify(settings)} }))`);
      },
      () => "telling the page its keyboard settings failed:",
    );
  }

  /** CDP Input.insertText: text no key types; call it from an enqueued task, like dispatchKeyEvent. */
  async insertText(text: string): Promise<void> {
    await (await this.control()).send("Input.insertText", { text });
  }

  /** Closes the page; gives up waiting on Chrome after 5 s. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.markClosed();
    const screencast = this.screencast;
    this.screencast = null;
    const control = this.controlSession;
    this.controlSession = null;
    const closing = (async () => {
      await screencast?.detach().catch(() => undefined);
      await control?.then((session) => session.detach()).catch(() => undefined);
      await this.page.close();
    })();
    const timeout = new Promise<"timeout">((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS, "timeout").unref());
    try {
      if ((await Promise.race([closing, timeout])) === "timeout") browserLog.warn(`closing a page took over ${CLOSE_TIMEOUT_MS} ms: left to the browser`);
    } catch {
      // the page is already gone
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  /** Runs a task in order with everything queued, unless the page has closed by its turn. */
  private run(task: () => Promise<void>): Promise<void> {
    return this.queue.run(async () => {
      if (!this.closed) await task();
    });
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
    this.removeAllListeners();
  }

  private warn(message: string, err: unknown): void {
    if (!this.closed) log.warn(message, err);
  }

  private control(): Promise<CDPSession> {
    if (this.controlSession === null) {
      this.controlSession = this.page.createCDPSession();
      this.controlSession
        .then((session) =>
          session.on("Runtime.bindingCalled", (event) => {
            if (event.name === READY_BINDING) {
              this.emit("page-ready");
              return;
            }
            if (event.name === PANE_BINDING) {
              browserLog.info(`page sent: ${event.payload}`);
              this.emit("pane-message", event.payload);
              return;
            }
            if (event.name !== KEYBOARD_BINDING || !this.role.isVirtualKeyboard) return;
            // The payload is always a string: whoever listens passes it to the focused page.
            browserLog.info(`keyboard page sent: ${event.payload}`);
            this.emit("keyboard-message", event.payload);
          }),
        )
        .catch(() => undefined);
    }
    return this.controlSession;
  }

  /** Adds xr_pane_ready and xr_pane, for good: they stay through navigations and reuse, and are harmless on a page that never calls them. */
  private async addPaneBindings(): Promise<void> {
    const session = await this.control();
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: READY_BINDING });
    await session.send("Runtime.addBinding", { name: PANE_BINDING });
  }

  /** Adds or removes the keyboard binding to match the role. Bindings survive navigation. */
  private async applyBinding(): Promise<void> {
    if (this.role.isVirtualKeyboard === this.bindingAdded) return;
    const session = await this.control();
    if (this.role.isVirtualKeyboard) {
      await session.send("Runtime.enable");
      await session.send("Runtime.addBinding", { name: KEYBOARD_BINDING });
    } else {
      await session.send("Runtime.removeBinding", { name: KEYBOARD_BINDING });
    }
    this.bindingAdded = this.role.isVirtualKeyboard;
  }

  private async endScreencast(): Promise<void> {
    const session = this.screencast;
    if (session === null) return;
    this.screencast = null;
    try {
      await session.send("Page.stopScreencast");
      await session.detach();
    } catch {
      // the page is already gone, and the screencast with it
    }
  }

  private async handleFrame(session: CDPSession, frame: Protocol.Page.ScreencastFrameEvent, onFrame: FrameHandler): Promise<void> {
    if (session !== this.screencast) return;
    try {
      await onFrame(frame.data);
    } catch (error) {
      if (session === this.screencast) browserLog.error("the frame handler failed on a screen update:", error);
    }
    try {
      await session.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
    } catch {
      // the page closed, or the screencast stopped, while the handler was busy with the frame
    }
  }
}
