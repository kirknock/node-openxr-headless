/**
 * What the virtual keyboard page sends over its binding (cdp_keyboard_channel,
 * web/src/keyboard/cdpChannel.ts):
 *
 *   {"status":"success","key":"a"}   a key: a "{name}" button or characters (sendKey)
 *   {"type":"layout","layout":"ru"}  the keyboard layout to take, by XKB name (sendLayout)
 *   {"type":"settings"}              asks for the keyboard settings (requestKeyboardSettings)
 *
 * Anything that isn't JSON is characters to type.
 */
export type VirtualKeyboardMessage = { type: "key"; key: string } | { type: "layout"; layout: string } | { type: "settings" };

/** The message, or null for a layout message without a layout name. */
export function parseVirtualKeyboardMessage(msg: string): VirtualKeyboardMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(msg);
  } catch {
    return { type: "key", key: msg }; // not JSON: plain text to type
  }
  if (typeof parsed !== "object" || parsed === null) return { type: "key", key: msg };
  const fields = parsed as { type?: unknown; key?: unknown; layout?: unknown };
  if (fields.type === "settings") return { type: "settings" };
  if (fields.type === "layout") {
    return typeof fields.layout === "string" && fields.layout !== "" ? { type: "layout", layout: fields.layout } : null;
  }
  return { type: "key", key: typeof fields.key === "string" ? fields.key : msg };
}
