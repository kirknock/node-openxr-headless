/**
 * What any page sends over its xr_pane binding (web/src/pane-channel.ts),
 * about its own pane:
 *
 *   {"type":"close"}  close the pane; the page is reset and kept for the next pane (closePane)
 *   {"type":"hide"}   take the pane out of the scene; the page runs on without frames (hidePane)
 *   {"type":"show"}   bring the hidden pane back (showPane)
 */
export type PaneMessage = { type: "close" } | { type: "hide" } | { type: "show" };

const TYPES: ReadonlySet<string> = new Set(["close", "hide", "show"]);

/** The message, or null for anything else. */
export function parsePaneMessage(payload: string): PaneMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const type = (parsed as { type?: unknown }).type;
  return typeof type === "string" && TYPES.has(type) ? ({ type } as PaneMessage) : null;
}
