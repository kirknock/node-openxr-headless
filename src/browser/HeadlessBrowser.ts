import { EventEmitter } from "node:events";
import { logger } from "@kirknock/node-openxr-core/log.js";
import puppeteer, { type Browser } from "puppeteer";
import { chromeExecutable } from "./chrome.js";
import { HeadlessPage, type PageOptions } from "./HeadlessPage.js";

export interface LaunchOptions {
  /** Default true. */
  headless?: boolean;
  /** The Chrome binary (default: chromeExecutable(undefined, bundledExecutablePath)). */
  executablePath?: string;
  /** The app's own Chrome, used when it exists and neither executablePath nor PUPPETEER_EXECUTABLE_PATH is given. */
  bundledExecutablePath?: string;
  /**
   * By default SIGINT exits the process at once and SIGTERM or SIGHUP close
   * Chrome. With this set, the caller must install its own signal handlers
   * first and exit with process.exit(), which still closes Chrome: an OpenXR
   * session must end through session.requestExit().
   */
  leaveSignalsToCaller?: boolean;
  /** How many released pages to keep for acquirePage (default 2). */
  maxIdlePages?: number;
}

export interface BrowserEvents {
  /** Chrome went away without close(): every page is closed. */
  disconnected: [];
}

/** How long close() waits for Chrome before killing it. */
const CLOSE_TIMEOUT_MS = 5000;
const log = logger("browser");

/**
 * One headless Chrome, talked to over pipes rather than a WebSocket. Pages
 * given back with releasePage are reset and kept for the next acquirePage,
 * which saves starting a window.
 */
export class HeadlessBrowser extends EventEmitter<BrowserEvents> implements AsyncDisposable {
  static async launch(options: LaunchOptions = {}): Promise<HeadlessBrowser> {
    const handleSignals = options.leaveSignalsToCaller !== true;
    const executablePath = chromeExecutable(options.executablePath, options.bundledExecutablePath);
    const headless = options.headless ?? true;
    const browser = await puppeteer.launch({
      executablePath,
      // chrome-headless-shell only has the old headless mode: Puppeteer calls it 'shell'.
      headless: headless && executablePath?.endsWith("chrome-headless-shell") ? "shell" : headless,
      pipe: true,
      timeout: 60000,
      handleSIGINT: handleSignals,
      handleSIGTERM: handleSignals,
      handleSIGHUP: handleSignals,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-accelerated-2d-canvas",
        "--no-first-run",
        "--no-zygote",
        "--remote-debugging-pipe",
      ],
    });
    return new HeadlessBrowser(browser, options.maxIdlePages ?? 2);
  }

  private readonly idlePages: HeadlessPage[] = [];
  private closing = false;

  private constructor(
    private readonly browser: Browser,
    private readonly maxIdlePages: number,
  ) {
    super();
    browser.once("disconnected", () => {
      if (this.closing) return;
      log.warn("Chrome went away");
      this.closing = true;
      this.emit("disconnected");
    });
  }

  /** Each page gets its own window, so that several pages all keep producing screen updates. */
  async newPage(options: PageOptions = {}): Promise<HeadlessPage> {
    // Not a tab: Chrome sends no screen updates for a window's background tabs.
    return new HeadlessPage(await this.browser.newPage({ type: "window" }), options);
  }

  /** A released page given the role, or a new one if none is kept. */
  async acquirePage(options: PageOptions = {}): Promise<HeadlessPage> {
    for (let page = this.idlePages.pop(); page !== undefined; page = this.idlePages.pop()) {
      if (page.isClosed) continue;
      await page.setRole(options);
      return page;
    }
    return this.newPage(options);
  }

  /**
   * Takes back a page its user is done with. With keep (the default) and
   * room in the pool it is reset and kept for acquirePage; otherwise closed.
   */
  async releasePage(page: HeadlessPage, { keep = true }: { keep?: boolean } = {}): Promise<void> {
    if (page.isClosed) return;
    if (!keep || this.closing || this.idlePages.length >= this.maxIdlePages) {
      await page.close();
      return;
    }
    try {
      await page.reset();
    } catch (err) {
      log.warn("resetting a page failed, closing it:", err);
      await page.close();
      return;
    }
    if (page.isClosed || this.closing || this.idlePages.length >= this.maxIdlePages) {
      await page.close();
      return;
    }
    this.idlePages.push(page);
  }

  /** How many released pages are kept. */
  get idlePageCount(): number {
    return this.idlePages.length;
  }

  /** Closes Chrome and every page; kills it if it hasn't gone after 5 s. */
  async close(): Promise<void> {
    if (this.closing && !this.browser.connected) return;
    this.closing = true;
    this.idlePages.length = 0;
    const timeout = new Promise<"timeout">((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS, "timeout").unref());
    const closed = this.browser.close().catch((err: unknown) => log.warn("closing Chrome failed:", err));
    if ((await Promise.race([closed, timeout])) === "timeout") {
      log.warn(`Chrome took over ${CLOSE_TIMEOUT_MS} ms to close: killing it`);
      this.browser.process()?.kill("SIGKILL");
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}
