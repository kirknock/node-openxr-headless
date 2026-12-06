/**
 * Presses and releases keys on one page at the physical-key level, with CDP
 * Input.dispatchKeyEvent: every event names the key by its DOM `code` (the
 * key's position, KeyA, ShiftLeft, Numpad7), keeps down and up apart, and
 * carries the modifiers held, so pages see what a real keyboard produces:
 * keydown/keypress/input/keyup, autorepeat, Shift+1 as "!", Ctrl+A as a
 * shortcut without text.
 *
 * The `key`, text and Windows key code come from Puppeteer's US layout
 * (USKeyboardLayout), so other layouts type US characters. Caps Lock and
 * Num Lock are tracked here: Num Lock starts on, as on most PCs.
 */
import { logger, type Logger } from "@kirknock/node-openxr-core/log.js";
import { _keyDefinitions, type KeyDefinition } from "puppeteer-core/internal/common/USKeyboardLayout.js";
import type { HeadlessPage } from "../../browser/HeadlessPage.js";
import { isModifierCode, Modifier, ModifierTracker, type ModifierMask } from "../modifiers.js";

/** The part of a page keys are sent through. */
export type KeyTarget = Pick<HeadlessPage, "enqueue" | "dispatchKeyEvent">;

/** Keys a PC keyboard has that Puppeteer's layout lacks (Windows key codes from Chromium). */
const EXTRA_KEYS: Readonly<Record<string, KeyDefinition>> = {
  IntlBackslash: { code: "IntlBackslash", keyCode: 226, key: "\\", shiftKey: "|" },
  NumpadComma: { code: "NumpadComma", keyCode: 194, key: ",", location: 3 },
  BrowserBack: { code: "BrowserBack", keyCode: 166, key: "BrowserBack" },
  BrowserForward: { code: "BrowserForward", keyCode: 167, key: "BrowserForward" },
  BrowserRefresh: { code: "BrowserRefresh", keyCode: 168, key: "BrowserRefresh" },
  BrowserStop: { code: "BrowserStop", keyCode: 169, key: "BrowserStop" },
  BrowserSearch: { code: "BrowserSearch", keyCode: 170, key: "BrowserSearch" },
  BrowserFavorites: { code: "BrowserFavorites", keyCode: 171, key: "BrowserFavorites" },
  BrowserHome: { code: "BrowserHome", keyCode: 172, key: "BrowserHome" },
};

/** The layout's entry for a DOM code, or undefined. */
export function keyDefinition(code: string): KeyDefinition | undefined {
  const definition = _keyDefinitions[code as keyof typeof _keyDefinitions] as KeyDefinition | undefined;
  return definition?.code === code ? definition : EXTRA_KEYS[code];
}

export interface KeyEventOptions {
  /** A repeat of a key still held (the keyboard's own autorepeat). */
  autoRepeat?: boolean;
  /** The X11/XKB keycode (evdev code + 8), when the key came from a real keyboard. */
  nativeKeyCode?: number;
}

/** What a held key was pressed as: its release must say the same. */
interface HeldKey {
  key: string;
  keyCode: number;
  location: number;
  nativeKeyCode: number | undefined;
}

export class KeyDispatcher {
  private readonly modifierKeys = new ModifierTracker();
  private capsLock = false;
  private numLock = true;
  private readonly held = new Map<string, HeldKey>();
  private readonly unknown = new Set<string>();

  constructor(private readonly page: KeyTarget, private readonly log: Logger = logger("keys")) {}

  /** The modifiers held now, for mouse events too. */
  get modifiers(): ModifierMask {
    return this.modifierKeys.mask;
  }

  /** Whether a key, by DOM code, is held. */
  isDown(code: string): boolean {
    return this.held.has(code);
  }

  /** Presses a key, or repeats it if it is still held (options.autoRepeat). */
  down(code: string, options: KeyEventOptions = {}): void {
    const definition = keyDefinition(code);
    if (definition === undefined) {
      this.warnUnknown(code);
      return;
    }
    const repeat = options.autoRepeat === true || this.held.has(code);
    this.modifierKeys.update(code, true);
    if (!repeat && code === "CapsLock") this.capsLock = !this.capsLock;
    if (!repeat && code === "NumLock") this.numLock = !this.numLock;

    const described = this.describe(definition);
    // Text only without Ctrl, Alt or Meta: those make a shortcut, not a character.
    const text = this.modifiers & ~Modifier.Shift ? "" : described.text;
    const held: HeldKey = { key: described.key, keyCode: described.keyCode, location: definition.location ?? 0, nativeKeyCode: options.nativeKeyCode };
    this.held.set(code, held);
    const modifiers = this.modifiers;
    this.page.enqueue(
      () =>
        this.page.dispatchKeyEvent({
          type: text ? "keyDown" : "rawKeyDown",
          modifiers,
          code,
          key: held.key,
          windowsVirtualKeyCode: held.keyCode,
          nativeVirtualKeyCode: held.nativeKeyCode ?? held.keyCode,
          text,
          unmodifiedText: text,
          autoRepeat: repeat,
          location: held.location,
          isKeypad: held.location === 3,
        }),
      () => `${code} down failed:`,
    );
  }

  /** Releases a key; one not held is ignored (its press went to another page). */
  up(code: string): void {
    const held = this.held.get(code);
    if (held === undefined) return;
    this.held.delete(code);
    this.modifierKeys.update(code, false);
    const modifiers = this.modifiers;
    this.page.enqueue(
      () =>
        this.page.dispatchKeyEvent({
          type: "keyUp",
          modifiers,
          code,
          key: held.key,
          windowsVirtualKeyCode: held.keyCode,
          nativeVirtualKeyCode: held.nativeKeyCode ?? held.keyCode,
          location: held.location,
          isKeypad: held.location === 3,
        }),
      () => `${code} up failed:`,
    );
  }

  /** Releases every held key, modifiers last: when the page loses the keyboard, nothing stays stuck down. */
  releaseAll(): void {
    const codes = [...this.held.keys()];
    for (const code of [...codes.filter((code) => !isModifierCode(code)), ...codes.filter(isModifierCode)]) this.up(code);
  }

  /** The key, text and key code a key gives with the modifiers and locks now. */
  private describe(definition: KeyDefinition): { key: string; keyCode: number; text: string } {
    const shift = (this.modifiers & Modifier.Shift) !== 0;
    let shifted = shift;
    if (definition.location === 3 && definition.shiftKey !== undefined) {
      // Puppeteer's numpad is the Num Lock off one, with the digits as its shift.
      shifted = this.numLock !== shift;
    } else if (/^Key[A-Z]$/.test(definition.code ?? "")) {
      shifted = this.capsLock !== shift;
    }
    let key = (shifted ? definition.shiftKey : undefined) ?? definition.key ?? "";
    let keyCode = (shifted ? definition.shiftKeyCode : undefined) ?? definition.keyCode ?? 0;
    // Num Lock off: the layout's decimal key has no name; a PC's gives Delete.
    if (definition.code === "NumpadDecimal" && !shifted) {
      key = "Delete";
      keyCode = 46;
    }
    const text = (shifted ? definition.shiftText : undefined) ?? definition.text ?? (key.length === 1 ? key : "");
    return { key, keyCode, text };
  }

  private warnUnknown(code: string): void {
    if (this.unknown.has(code)) return;
    this.unknown.add(code);
    this.log.warn(`no key definition for ${code}: not sent`);
  }
}
