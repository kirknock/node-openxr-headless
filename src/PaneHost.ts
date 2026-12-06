/**
 * The panes of one headless Chrome: opens a page on a pane (with the
 * controllers' input and the thumbstick steps on its bar), and closes one
 * pane or all of them. Pages of closed panes are kept for the next pane, so
 * opening one again needs no new window. One keyboard focus and one PC
 * keyboard and mouse serve every pane.
 *
 *   const host = await PaneHost.start(xr, interactions, { physicalInput });
 *   const view = await host.open(pane, { url, width, height });
 *   await view.navigate(otherUrl);  await view.hide();  await view.show();
 *   await host.close(view);  await host.closeAll();
 *   await host[Symbol.asyncDispose]();  // the panes, then Chrome
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import { HeadlessBrowser, type LaunchOptions } from "./browser/HeadlessBrowser.js";
import { InputFocus } from "./input/InputFocus.js";
import type { PhysicalInputOwner } from "./input/physical/PhysicalInputOwner.js";
import { PhysicalInputRouter } from "./input/physical/PhysicalInputRouter.js";
import type { PhysicalInputSource } from "./input/physical/PhysicalInputSource.js";
import { PageView, type PageViewOptions } from "./PageView.js";
import type { CommonPaneInteractions } from "./pane/CommonPaneInteractions.js";
import type { HeadlessPane } from "./pane/HeadlessPane.js";
import { connectPaneControllerInput, type PaneControllerInputSource } from "./pane/PaneControllerInput.js";
import { followKeyboardLayout, type KeyboardLayoutSource, type KeyboardSettings } from "./input/KeyboardLayout.js";

export interface PaneHostOptions {
  launch?: LaunchOptions;
  /** A PC keyboard and mouse, sent to the focused panes (an app adapts node-openxr-inputs' devices, e.g. xr-headless-browser-app's src/inputs). */
  physicalInput?: PhysicalInputSource;
  /**
   * Who has the PC's keyboard and mouse (an app's own, e.g. xr-headless-browser-app's InputOwnership): while other programs have
   * them the panes ignore physicalInput, and a page taking the keyboard focus (a trigger press on
   * a page that takes keyboard input) takes them back.
   */
  physicalInputOwner?: PhysicalInputOwner;
  /** Called for Ctrl+C on the PC's keyboard (see PhysicalInputRouterOptions). */
  onInterrupt?: () => void;
  /** The keyboard layout, kept in focus.layout for every pane and shown by virtual keyboard pages; with or without physicalInput (an app's own, e.g. xr-headless-browser-app's LayoutSwitcherSource). */
  keyboardLayout?: KeyboardLayoutSource;
  /** What virtual keyboard pages are told when they ask for their settings (PageViewOptions.keyboardSettings). */
  keyboardSettings?: KeyboardSettings;
  /** Called when a virtual keyboard page asks for a keyboard layout (PageViewOptions.onLayoutRequest), for every pane. */
  onLayoutRequest?: (layout: string) => void;
}

const log = logger("pane");

/** Enables the router while the panes have the keyboard and mouse; a page given the keyboard takes them back. */
function followOwner(owner: PhysicalInputOwner, router: PhysicalInputRouter, focus: InputFocus<PageView>): Disposable {
  const follow = (): void => router.setEnabled(owner.state !== "others");
  follow();
  owner.on("change", follow);
  const focused = focus.onKeyboardFocus(() => {
    if (owner.state === "others") owner.takeForApp();
  });
  return {
    [Symbol.dispose]: () => {
      owner.off("change", follow);
      focused[Symbol.dispose]();
    },
  };
}

export class PaneHost implements AsyncDisposable {
  private readonly openViews = new Set<PageView>();
  private disposed = false;

  /** Launches Chrome and starts routing the PC's input and following the keyboard layout, if given. */
  static async start(xr: PaneControllerInputSource, interactions: CommonPaneInteractions, options: PaneHostOptions = {}): Promise<PaneHost> {
    await using stack = new AsyncDisposableStack();
    const browser = stack.use(await HeadlessBrowser.launch(options.launch));
    const focus = new InputFocus<PageView>();
    if (options.physicalInput !== undefined) {
      const router = stack.use(new PhysicalInputRouter(options.physicalInput, focus, { onInterrupt: options.onInterrupt }));
      const owner = options.physicalInputOwner;
      if (owner !== undefined) stack.use(followOwner(owner, router, focus));
    }
    if (options.keyboardLayout !== undefined) stack.use(followKeyboardLayout(options.keyboardLayout, focus));
    return new PaneHost(xr, interactions, browser, focus, options, stack.move());
  }

  private constructor(
    private readonly xr: PaneControllerInputSource,
    private readonly interactions: CommonPaneInteractions,
    readonly browser: HeadlessBrowser,
    /** Where the keyboard and the PC's mouse go, among these panes. */
    readonly focus: InputFocus<PageView>,
    /** What every page view is given: the layout requests' callback, the layout and the keyboard settings. */
    private readonly keyboard: Pick<PaneHostOptions, "onLayoutRequest" | "keyboardLayout" | "keyboardSettings">,
    /** The router, the layout's follower and Chrome, disposed in reverse order. */
    private readonly resources: AsyncDisposableStack,
  ) {
    browser.on("disconnected", () => void this.closeAll({ keepPages: false }));
  }

  /** The panes open now, in the order they opened. */
  get views(): readonly PageView[] {
    return [...this.openViews];
  }

  /**
   * Shows a page on the pane and connects the controllers to it. The host
   * owns the pane from here on: closing the view disposes it. If the page
   * can't be had, the pane is disposed and this throws.
   */
  async open(pane: HeadlessPane, options: PageViewOptions): Promise<PageView> {
    if (this.disposed) {
      pane.dispose();
      throw new Error("PaneHost: closed");
    }
    connectPaneControllerInput(this.xr, pane, this.interactions); // disconnected when the pane is disposed
    let view: PageView;
    try {
      view = await PageView.open(this.browser, this.focus, pane, { onLayoutRequest: this.keyboard.onLayoutRequest, keyboardLayout: this.keyboard.keyboardLayout, keyboardSettings: this.keyboard.keyboardSettings, ...options });
    } catch (err) {
      pane.dispose();
      throw err;
    }
    this.openViews.add(view);
    void view.closed.then(() => this.openViews.delete(view));
    log.info(`opened ${options.url}`);
    return view;
  }

  /** Every open pane keeps its current image until released (PageView.holdFrames). */
  holdFrames(): Disposable {
    const holds = this.views.map((view) => view.holdFrames());
    return { [Symbol.dispose]: () => holds.forEach((hold) => hold[Symbol.dispose]()) };
  }

  /** Closes one pane; its page is kept for the next open. */
  close(view: PageView): Promise<void> {
    return view.close();
  }

  /** Closes every pane; with keepPages (the default) Chrome keeps their pages for reuse. */
  async closeAll({ keepPages = true }: { keepPages?: boolean } = {}): Promise<void> {
    await Promise.all(this.views.map((view) => view.close({ keepPage: keepPages })));
  }

  /** Closes every pane, stops the PC's input and closes Chrome. */
  async [Symbol.asyncDispose](): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.closeAll({ keepPages: false });
    await this.resources.disposeAsync();
  }
}
