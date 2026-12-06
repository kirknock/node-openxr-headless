/**
 * The keyboard page's generated layouts (web/src/keyboard/xkb-layouts.json, from
 * scripts/generate-keyboard-layouts.ts) against the desktop's layout list it is made from
 * (@kirknock/node-openxr-inputs-layouts/xkb-layouts.json).
 *
 * Asserts:
 *   - "us" is first; every layout has 6 rows on both levels, with our fixed rows and edges
 *   - every key is the name the app's layout changes carry: groupLayoutName(layout, variant)
 *   - the page has every listed layout libxkbcommon compiles (all but "custom"), with the list's metadata,
 *     and the desktop's usual ones (us, gb, ru, de(nodeadkeys))
 *   - metadata, where present, has the right types
 *   - us and gb are the rows the page used to have by hand; ru, de and fr are spot-checked (de's dead keys shown)
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { groupLayoutName } from "@kirknock/node-openxr-inputs-layouts/platforms/x11/X11Keyboard.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

interface Layout {
  layout?: string;
  variant?: string;
  label?: string;
  description?: string;
  languages?: string[];
  countries?: string[];
  shape?: string;
  default: string[];
  shift: string[];
}
const read = (file: string): Record<string, Layout> => (JSON.parse(readFileSync(file, "utf8")) as { layouts: Record<string, Layout> }).layouts;
const page = read("web/src/keyboard/xkb-layouts.json");
const list = read(createRequire(import.meta.url).resolve("@kirknock/node-openxr-inputs-layouts/xkb-layouts.json"));
const names = Object.keys(page);

const F_ROW = "{escape} {f1} {f2} {f3} {f4} {f5} {f6} {f7} {f8} {f9} {f10} {f11} {f12}";
const MODIFIER_ROW = "{controlleft} {metaleft} {altleft} {space} {altright} {metaright} {contextmenu} {controlright}";
const strings = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((v) => typeof v === "string"));

check("us is first", names[0] === "us");
check("hundreds of layouts", names.length > 500);
const badShape = names.filter((name) =>
  [page[name].default, page[name].shift].some(
    (rows) =>
      rows.length !== 6 ||
      rows[0] !== F_ROW ||
      rows[5] !== MODIFIER_ROW ||
      !rows[1].endsWith(" {backspace}") ||
      !rows[2].startsWith("{tab} ") ||
      !/^\{capslock\} .* \{enter\}$/.test(rows[3]) ||
      !/^\{shiftleft\} .* \{shiftright\}$/.test(rows[4]),
  ),
);
check(`every layout has our rows (bad: ${badShape.slice(0, 5).join(" ")})`, badShape.length === 0);
const badKeys = names.filter((name) => groupLayoutName(page[name].layout ?? "", page[name].variant ?? "", 0) !== name);
check(`every key is groupLayoutName(layout, variant) (bad: ${badKeys.slice(0, 5).join(" ")})`, badKeys.length === 0);
check("the page has every listed layout but custom", JSON.stringify(Object.keys(list).filter((name) => name !== "custom")) === JSON.stringify(names));
check(
  "with the list's metadata",
  names.every((name) => {
    const { layout, variant, label, description, languages, countries } = page[name];
    return JSON.stringify({ layout, variant, label, description, languages, countries }) === JSON.stringify(list[name]);
  }),
);
check("the desktop's usual layouts are there", ["us", "gb", "ru", "de(nodeadkeys)"].every((name) => names.includes(name)));
const badInfo = names.filter((name) => {
  const { label, description, languages, countries, shape } = page[name];
  return (
    (label !== undefined && typeof label !== "string") ||
    (description !== undefined && typeof description !== "string") ||
    !strings(languages) ||
    !strings(countries) ||
    !["ansi", "iso"].includes(shape ?? "")
  );
});
check(`metadata has the right types (bad: ${badInfo.slice(0, 5).join(" ")})`, badInfo.length === 0);
check("gb's metadata", page.gb.description === "English (UK)" && page.gb.label === "en" && page.gb.languages?.[0] === "eng" && page.gb.shape === "iso");
check("a variant takes its layout's label", page["gb(extd)"].label === "en" && page["gb(extd)"].variant === "extd");

// The rows the page had by hand before they were generated.
const keyRows = (name: string, level: "default" | "shift"): string[] => page[name][level].slice(1, 5);
check(
  "us as written by hand",
  JSON.stringify(keyRows("us", "default")) ===
    JSON.stringify(["` 1 2 3 4 5 6 7 8 9 0 - = {backspace}", "{tab} q w e r t y u i o p [ ] \\", "{capslock} a s d f g h j k l ; ' {enter}", "{shiftleft} z x c v b n m , . / {shiftright}"]) &&
    JSON.stringify(keyRows("us", "shift")) ===
      JSON.stringify(["~ ! @ # $ % ^ & * ( ) _ + {backspace}", "{tab} Q W E R T Y U I O P { } |", '{capslock} A S D F G H J K L : " {enter}', "{shiftleft} Z X C V B N M < > ? {shiftright}"]),
);
check(
  "gb as written by hand",
  JSON.stringify(keyRows("gb", "default")) ===
    JSON.stringify(["` 1 2 3 4 5 6 7 8 9 0 - = {backspace}", "{tab} q w e r t y u i o p [ ]", "{capslock} a s d f g h j k l ; ' # {enter}", "{shiftleft} \\ z x c v b n m , . / {shiftright}"]) &&
    JSON.stringify(keyRows("gb", "shift")) ===
      JSON.stringify(['¬ ! " £ $ % ^ & * ( ) _ + {backspace}', "{tab} Q W E R T Y U I O P { }", "{capslock} A S D F G H J K L : @ ~ {enter}", "{shiftleft} | Z X C V B N M < > ? {shiftright}"]),
);
check("ru: Cyrillic letters", page.ru.default[2] === "{tab} й ц у к е н г ш щ з х ъ" && page.ru.shift[1].startsWith('Ё ! " №'));
check("de: QWERTZ with its dead keys shown", page.de.default[2] === "{tab} q w e r t z u i o p ü +" && page.de.default[1].startsWith("^ ") && page.de.default[1].includes(" ß ´ "));
check("fr: AZERTY", page.fr.default[2].startsWith("{tab} a z e r t y") && page.fr.default[3].startsWith("{capslock} q s d f"));

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
