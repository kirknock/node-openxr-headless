import { ModifierTracker } from "./modifiers.js";

/** What InputFocus needs from whatever it points at. */
export interface Focusable {
  /** It lost the keyboard: release every key still held there. */
  releaseKeys(): void;
  /** It stopped being the pointer target: hide its cursor mark. */
  hideCursor(): void;
}

/**
 * Where input goes, for the pages of one browser:
 *
 *   keyboard      the page keys go to: the PC's keyboard and the virtual keyboard page
 *   pointer       the page the PC's mouse drives: the one a laser last moved on or clicked
 *   keyObservers  pages that see every PC key as well, focused or not (the virtual keyboard page)
 *
 * and the modifiers held on the PC's keyboard, which every mouse event
 * carries (Ctrl+click), whichever page it goes to, and the keyboard layout.
 */
export class InputFocus<T extends Focusable> {
  readonly modifiers = new ModifierTracker();
  /** The keyboard layout by XKB name ("us", "ru"), kept by followKeyboardLayout (PaneHost's keyboardLayout); null if unknown. */
  layout: string | null = null;
  private keyboardTarget: T | null = null;
  private pointerTarget: T | null = null;
  private readonly observers = new Set<T>();
  private readonly keyboardListeners = new Set<() => void>();

  get keyboard(): T | null {
    return this.keyboardTarget;
  }

  get pointer(): T | null {
    return this.pointerTarget;
  }

  get keyObservers(): ReadonlySet<T> {
    return this.observers;
  }

  /** Gives the keyboard to a page; the one losing it gets its held keys released. */
  focusKeyboard(target: T): void {
    const previous = this.keyboardTarget;
    this.keyboardTarget = target;
    if (previous !== null && previous !== target) previous.releaseKeys();
    for (const listener of this.keyboardListeners) listener();
  }

  /** Calls the listener each time a page is given the keyboard, again or not, until the result is disposed. */
  onKeyboardFocus(listener: () => void): Disposable {
    this.keyboardListeners.add(listener);
    return { [Symbol.dispose]: () => void this.keyboardListeners.delete(listener) };
  }

  /** Makes a page the pointer target; the one losing it hides its cursor mark. */
  pointAt(target: T): void {
    if (this.pointerTarget === target) return;
    this.pointerTarget?.hideCursor();
    this.pointerTarget = target;
  }

  /** Sends a page every PC key too, besides the page that has the keyboard. */
  addKeyObserver(target: T): void {
    this.observers.add(target);
  }

  /** Stops sending a page every PC key; its held keys are released. */
  removeKeyObserver(target: T): void {
    if (this.observers.delete(target)) target.releaseKeys();
  }

  /** Drops a page that is going away (or hidden): it gets no keys, as the focus or as an observer. */
  forget(target: T): void {
    this.observers.delete(target);
    if (this.keyboardTarget === target) this.keyboardTarget = null;
    if (this.pointerTarget === target) this.pointerTarget = null;
  }
}
