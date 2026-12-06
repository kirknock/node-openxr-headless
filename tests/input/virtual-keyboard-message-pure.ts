/**
 * The virtual keyboard page's messages (cdp_keyboard_channel), without Chrome.
 *
 * Asserts:
 *   - sendKey's JSON is a key; plain text is characters to type; JSON without a key is typed as is
 *   - sendLayout's JSON is a layout; one without a layout name (or an empty one) is invalid (null)
 *   - KeyboardController.virtualKey types a key message, and nothing for a layout message;
 *     a character no US key types (£) is inserted as text
 *   - the settings request parses, and types nothing
 *   - the keyboard page's layouts: us first; an unknown layout shows the fallback's keys, else the first's
 *   - the layouts offered: layoutsToPreload, then layoutDefault, then ones already reported, each once;
 *     a reported layout is added at the end once
 */
import { KeyboardController, type KeyboardTarget } from "../../src/input/keyboard/KeyboardController.js";
import { activeLayoutList, LAYOUT_NAMES, layoutToShow, supportedLayouts, withLayout } from "../../web/src/keyboard/layout.js";
import { parseVirtualKeyboardMessage, type VirtualKeyboardMessage } from "../../src/input/keyboard/virtualKeyboardMessage.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}
const same = (a: VirtualKeyboardMessage | null, b: VirtualKeyboardMessage | null): boolean => JSON.stringify(a) === JSON.stringify(b);

check("sendKey's message is a key", same(parseVirtualKeyboardMessage('{"status":"success","key":"{enter}"}'), { type: "key", key: "{enter}" }));
check("plain text is characters", same(parseVirtualKeyboardMessage("hi"), { type: "key", key: "hi" }));
check("JSON without a key is typed as is", same(parseVirtualKeyboardMessage("42"), { type: "key", key: "42" }));
check("sendLayout's message is a layout", same(parseVirtualKeyboardMessage('{"type":"layout","layout":"ru"}'), { type: "layout", layout: "ru" }));
check("a layout message without a name is invalid", parseVirtualKeyboardMessage('{"type":"layout"}') === null);
check("an empty layout name is invalid", parseVirtualKeyboardMessage('{"type":"layout","layout":""}') === null);
check("the settings request", same(parseVirtualKeyboardMessage('{"type":"settings"}'), { type: "settings" }));

{
  const sent: string[] = [];
  const page: KeyboardTarget = {
    enqueue: (task) => void task(),
    dispatchKeyEvent: async (params) => void sent.push(`${params.type}:${params.code}`),
    insertText: async (text) => void sent.push(`text:${text}`),
  };
  const keyboard = new KeyboardController(page);
  keyboard.virtualKey('{"type":"layout","layout":"ru"}');
  check("a layout message types nothing", sent.length === 0);
  keyboard.virtualKey('{"type":"settings"}');
  check("a settings request types nothing", sent.length === 0);
  keyboard.virtualKey('{"status":"success","key":"a"}');
  await new Promise((resolve) => setTimeout(resolve, 0));
  check("a key message types the key", sent.join(" ") === "keyDown:KeyA keyUp:KeyA");
  sent.length = 0;
  keyboard.virtualKey('{"status":"success","key":"£"}');
  await new Promise((resolve) => setTimeout(resolve, 0));
  check("£ is inserted as text", sent.join(" ") === "text:£");
}

check("the page's layouts start with us", LAYOUT_NAMES[0] === "us" && LAYOUT_NAMES.includes("gb"));
check("a supported layout is shown as is", layoutToShow("gb") === "gb" && layoutToShow("us") === "us");
check("an unknown layout shows as the first", layoutToShow("xx") === "us" && layoutToShow("") === "us");
check("an unknown layout shows the fallback", layoutToShow("xx", "de") === "de" && layoutToShow("xx", "yy") === "us" && layoutToShow("ru", "de") === "ru");
check("offered: preloaded then the default", activeLayoutList(["us", "gb"], "us").join(" ") === "us gb" && activeLayoutList(["de"], "fr").join(" ") === "de fr");
check("offered: reported ones kept, each once", activeLayoutList(["us", "gb"], "us", ["ru", "gb"]).join(" ") === "us gb ru");
check("a reported layout is added once", withLayout(["us", "gb"], "ru").join(" ") === "us gb ru" && withLayout(["us", "gb"], "gb").join(" ") === "us gb");
check("gb has £ on Shift+3 and # beside Enter", supportedLayouts.gb.shift[1].split(" ")[3] === "£" && supportedLayouts.gb.default[3].includes("' # {enter}"));

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
