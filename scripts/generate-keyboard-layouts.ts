/**
 * Generates the keyboard page's layouts: every layout and variant of the
 * desktop's layout list (@kirknock/node-openxr-inputs-layouts/xkb-layouts.json:
 * names and metadata from xkb-data's evdev.xml), with the characters each key
 * types read through libxkbcommon (koffi). Run by hand when xkb-data changes
 * (npm run kbd:layouts, after the package's list is regenerated); writes
 * web/src/keyboard/xkb-layouts.json.
 *
 * Each layout keeps the list's key, the name the app's layout changes carry
 * ("us", "de(nodeadkeys)"). Only levels 1 and 2 (default, shift) are read;
 * AltGr's are not. A layout libxkbcommon can't compile ("custom") is skipped.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import koffi from "koffi";

const PAGE_FILE = "web/src/keyboard/xkb-layouts.json";
const LIST_FILE = createRequire(import.meta.url).resolve("@kirknock/node-openxr-inputs-layouts/xkb-layouts.json");

interface ListedLayout {
  layout: string;
  variant: string;
  label?: string;
  description?: string;
  languages?: string[];
  countries?: string[];
}

/** The desktop's layouts, keyed by name, in the list's order ("us" first). */
function readList(): Record<string, ListedLayout> {
  return (JSON.parse(readFileSync(LIST_FILE, "utf8")) as { layouts: Record<string, ListedLayout> }).layouts;
}

// --- libxkbcommon: what each key types ---------------------------------------

const xkb = koffi.load("libxkbcommon.so.0");
const RuleNames = koffi.struct("xkb_rule_names", { rules: "const char*", model: "const char*", layout: "const char*", variant: "const char*", options: "const char*" });
const contextNew = xkb.func("void* xkb_context_new(int)");
const keymapNew = xkb.func("void* xkb_keymap_new_from_names(void*, const xkb_rule_names*, int)");
const keymapUnref = xkb.func("void xkb_keymap_unref(void*)");
const symsByLevel = xkb.func("int xkb_keymap_key_get_syms_by_level(void*, uint32_t, uint32_t, uint32_t, _Out_ uint32_t**)");
const keysymToUtf8 = xkb.func("int xkb_keysym_to_utf8(uint32_t, _Out_ uint8_t*, size_t)");
const keysymName = xkb.func("int xkb_keysym_get_name(uint32_t, _Out_ uint8_t*, size_t)");
void RuleNames;

const context = contextNew(0);
if (context === null) throw new Error("xkb_context_new failed");

/** Dead keys type nothing on their own: shown as their spacing character. */
const DEAD: Record<string, string> = {
  dead_grave: "`", dead_acute: "´", dead_circumflex: "^", dead_tilde: "~", dead_macron: "¯", dead_breve: "˘",
  dead_abovedot: "˙", dead_diaeresis: "¨", dead_abovering: "˚", dead_doubleacute: "˝", dead_caron: "ˇ",
  dead_cedilla: "¸", dead_ogonek: "˛", dead_iota: "ͺ", dead_belowdot: "̣", dead_hook: "̉", dead_horn: "̛",
  dead_stroke: "/", dead_semivoiced_sound: "゜", dead_voiced_sound: "゛", dead_greek: "µ", dead_currency: "¤",
};

/** The first `length` bytes as UTF-8 ("" for a length below 1). */
function cString(buffer: Uint8Array, length: number): string {
  return length > 0 ? Buffer.from(buffer.subarray(0, length)).toString("utf8") : "";
}

/** What the key types on a level (0 = default, 1 = shift): "" if nothing. */
function keyText(keymap: unknown, evdevCode: number, level: number): string {
  const out: unknown[] = [null];
  const count = symsByLevel(keymap, evdevCode + 8, 0, level, out) as number;
  if (count < 1 || out[0] === null) return "";
  const keysym = (koffi.decode(out[0], "uint32_t", 1) as number[])[0]!;
  const buffer = new Uint8Array(64);
  // xkb_keysym_to_utf8 counts the terminating NUL; xkb_keysym_get_name doesn't.
  const typed = cString(buffer, (keysymToUtf8(keysym, buffer, buffer.length) as number) - 1);
  if (typed !== "" && typed.trim() !== "") return typed;
  const name = cString(buffer, keysymName(keysym, buffer, buffer.length) as number);
  return DEAD[name] ?? "";
}

// --- the grid: our rows around the generated keys ----------------------------

const NUMBER_ROW = [41, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]; // KEY_GRAVE, KEY_1…KEY_0, KEY_MINUS, KEY_EQUAL
const TOP_ROW = [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]; // KEY_Q…KEY_RIGHTBRACE
const HOME_ROW = [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40]; // KEY_A…KEY_APOSTROPHE
const BOTTOM_ROW = [44, 45, 46, 47, 48, 49, 50, 51, 52, 53]; // KEY_Z…KEY_SLASH
const KEY_BACKSLASH = 43;
const KEY_102ND = 86;
const F_ROW = "{escape} {f1} {f2} {f3} {f4} {f5} {f6} {f7} {f8} {f9} {f10} {f11} {f12}";
const MODIFIER_ROW = "{controlleft} {metaleft} {altleft} {space} {altright} {metaright} {contextmenu} {controlright}";
/** A key that types nothing: a blank button (the page labels it ""; the app ignores it). */
const BLANK = "{none}";

type Shape = "ansi" | "iso";
/** ANSI (104 keys, \ above Enter) for US layouts; ISO (105, a key beside Enter and one beside the left Shift) for the rest. */
const shapeOf = (layout: string): Shape => (layout === "us" ? "ansi" : "iso");

function rows(keymap: unknown, shape: Shape, level: number): string[] {
  const keys = (codes: number[]): string => codes.map((code) => keyText(keymap, code, level) || keyText(keymap, code, 0) || BLANK).join(" ");
  const iso = shape === "iso";
  return [
    F_ROW,
    `${keys(NUMBER_ROW)} {backspace}`,
    `{tab} ${keys(iso ? TOP_ROW : [...TOP_ROW, KEY_BACKSLASH])}`,
    `{capslock} ${keys(iso ? [...HOME_ROW, KEY_BACKSLASH] : HOME_ROW)} {enter}`,
    `{shiftleft} ${keys(iso ? [KEY_102ND, ...BOTTOM_ROW] : BOTTOM_ROW)} {shiftright}`,
    MODIFIER_ROW,
  ];
}

// --- write -------------------------------------------------------------------

const version = execFileSync("dpkg-query", ["-W", "-f=${Version}", "xkb-data"], { encoding: "utf8" });
const source = `xkb-data ${version} (the layout list, symbols/) via libxkbcommon`;
const license = "xkeyboard-config: MIT/X11-style licence (see /usr/share/doc/xkb-data/copyright)";

const pageLayouts: Record<string, object> = {};
let failed = 0;
for (const [name, info] of Object.entries(readList())) {
  const { layout, variant } = info;
  const keymap = keymapNew(context, { rules: "evdev", model: "pc105", layout, variant, options: null }, 0);
  if (keymap === null) {
    console.warn(`skipped ${name}: libxkbcommon can't compile it`);
    failed++;
    continue;
  }
  const shape = shapeOf(layout);
  pageLayouts[name] = { ...info, shape, default: rows(keymap, shape, 0), shift: rows(keymap, shape, 1) };
  keymapUnref(keymap);
}

// "us" first: the page's default and fallback.
writeFileSync(PAGE_FILE, `${JSON.stringify({ source, license, layouts: { us: pageLayouts.us, ...pageLayouts } }, null, 1)}\n`);
console.log(`${Object.keys(pageLayouts).length} layouts written (${failed} skipped): ${PAGE_FILE}`);
