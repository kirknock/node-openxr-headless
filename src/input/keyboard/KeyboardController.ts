import { logger } from "@kirknock/node-openxr-core/log.js";
import type { HeadlessPage } from "../../browser/HeadlessPage.js";
import { _keyDefinitions } from "puppeteer-core/internal/common/USKeyboardLayout.js";
import type { PhysicalKeyEvent } from "../physical/PhysicalInputSource.js";
import { KeyDispatcher, type KeyTarget } from "./KeyDispatcher.js";
import { parseVirtualKeyboardMessage } from "./virtualKeyboardMessage.js";
import { VIRTUAL_KEY_TO_DOM_CODE } from "./virtualKeyToDomCode.js";

const log = logger("keys");

/** Ctrl, Alt and Meta on the virtual keyboard latch until the next key, so Ctrl then C is Ctrl+C. */
const LATCHING = new Set(["ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"]);
/** Shift and Caps Lock only switch the virtual keyboard's own layout: it then sends the shifted characters. */
const LAYOUT_ONLY = new Set(["ShiftLeft", "ShiftRight", "CapsLock"]);

/** The main-block key (not the numpad) that types a character on a US keyboard, and whether it needs Shift. */
const CHARACTER_KEYS: ReadonlyMap<string, { code: string; shift: boolean }> = (() => {
  const keys = new Map<string, { code: string; shift: boolean }>();
  for (const [name, definition] of Object.entries(_keyDefinitions)) {
    if (definition.code !== name || definition.location === 3) continue;
    if (definition.key?.length === 1 && !keys.has(definition.key)) keys.set(definition.key, { code: name, shift: false });
    if (definition.shiftKey?.length === 1 && !keys.has(definition.shiftKey)) keys.set(definition.shiftKey, { code: name, shift: true });
  }
  return keys;
})();

/** The page a KeyboardController types into: keys, and text that no key types. */
export type KeyboardTarget = KeyTarget & Pick<HeadlessPage, "insertText">;

/**
 * Keys for one page, at the physical-key level (KeyDispatcher): from a PC
 * keyboard (physicalKey) and from the virtual /keyboard page (virtualKey).
 */
export class KeyboardController {
  private readonly keys: KeyDispatcher;
  private readonly latched = new Set<string>();

  constructor(private readonly page: KeyboardTarget) {
    this.keys = new KeyDispatcher(page, log);
  }

  /** A key of a PC keyboard: down, its autorepeats and up, as the keyboard sent them. */
  physicalKey(event: PhysicalKeyEvent): void {
    if (event.state === "up") this.keys.up(event.code);
    else this.keys.down(event.code, { autoRepeat: event.state === "repeat", nativeKeyCode: event.nativeKeyCode });
  }

  /** A tap on the virtual keyboard page (its cdp_keyboard_channel message): a "{name}" button or characters. A layout or settings message types nothing. */
  virtualKey(msg: string): void {
    const message = parseVirtualKeyboardMessage(msg);
    if (message?.type !== "key") return;
    const key = message.key;
    const named = /^\{(\w+)\}$/.exec(key)?.[1];
    if (named !== undefined) {
      const code = VIRTUAL_KEY_TO_DOM_CODE[named];
      if (code === undefined || LAYOUT_ONLY.has(code)) return;
      if (LATCHING.has(code)) {
        if (!this.latched.delete(code)) this.latched.add(code);
        return;
      }
      this.tap(code, false);
      return;
    }
    for (const character of key) {
      const found = CHARACTER_KEYS.get(character);
      if (found === undefined) this.insert(character);
      else this.tap(found.code, found.shift);
    }
  }

  releaseAll(): void {
    this.keys.releaseAll();
    this.latched.clear();
  }

  /** A character no US key types (£ on a UK layout): inserted as text, with no key events; latched modifiers are dropped. */
  private insert(character: string): void {
    this.latched.clear();
    this.page.enqueue(
      () => this.page.insertText(character),
      () => `inserting "${character}" failed:`,
    );
  }

  /** Down and up, inside the latched modifiers (and Shift if needed), which are then released. */
  private tap(code: string, shift: boolean): void {
    const modifiers = [...this.latched, ...(shift ? ["ShiftLeft"] : [])].filter((modifier) => !this.keys.isDown(modifier));
    for (const modifier of modifiers) this.keys.down(modifier);
    this.keys.down(code);
    this.keys.up(code);
    for (const modifier of modifiers.reverse()) this.keys.up(modifier);
    this.latched.clear();
  }
}
