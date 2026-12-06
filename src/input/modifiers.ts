/** CDP's modifier bits (Input.dispatchKeyEvent / dispatchMouseEvent `modifiers`). */
export const Modifier = { None: 0, Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;

/** A set of Modifier bits: branded, so a pixel or a button mask can't pass for one. */
export type ModifierMask = number & { readonly __brand: "ModifierMask" };

export const NO_MODIFIERS = Modifier.None as ModifierMask;

/** The modifier each modifier key sets, by DOM code. */
const MODIFIER_CODES = {
  AltLeft: Modifier.Alt,
  AltRight: Modifier.Alt,
  ControlLeft: Modifier.Control,
  ControlRight: Modifier.Control,
  MetaLeft: Modifier.Meta,
  MetaRight: Modifier.Meta,
  ShiftLeft: Modifier.Shift,
  ShiftRight: Modifier.Shift,
} as const satisfies Record<string, number>;

export type ModifierCode = keyof typeof MODIFIER_CODES;

export function isModifierCode(code: string): code is ModifierCode {
  return Object.hasOwn(MODIFIER_CODES, code);
}

/**
 * The modifiers held, from the modifier keys pressed and released (DOM codes):
 * Shift stays on while either Shift key is down.
 */
export class ModifierTracker {
  private readonly held = new Set<ModifierCode>();
  private bits = NO_MODIFIERS;

  get mask(): ModifierMask {
    return this.bits;
  }

  /** Whether that modifier is the only one held. */
  only(modifier: number): boolean {
    return this.bits === modifier;
  }

  /** Records a key going down or up; returns whether it was a modifier key. */
  update(code: string, down: boolean): boolean {
    if (!isModifierCode(code)) return false;
    if (down) this.held.add(code);
    else this.held.delete(code);
    let bits = 0;
    for (const held of this.held) bits |= MODIFIER_CODES[held];
    this.bits = bits as ModifierMask;
    return true;
  }

  clear(): void {
    this.held.clear();
    this.bits = NO_MODIFIERS;
  }
}
