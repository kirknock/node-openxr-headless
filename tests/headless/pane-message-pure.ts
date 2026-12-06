/**
 * What a page sends about its own pane (xr_pane, src/paneMessage.ts), without Chrome.
 *
 * Asserts:
 *   - closePane, hidePane and showPane's JSON parse to close, hide and show
 *   - anything else is no message (null): not JSON, not an object, no type, an unknown type
 */
import { parsePaneMessage } from "../../src/paneMessage.js";

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failures++;
}

for (const type of ["close", "hide", "show"]) {
  check(`${type} parses`, parsePaneMessage(JSON.stringify({ type }))?.type === type);
}
for (const payload of ["close", "42", "null", '"hide"', "{}", '{"type":"open"}', '{"type":7}']) {
  check(`${payload} is no message`, parsePaneMessage(payload) === null);
}

console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
