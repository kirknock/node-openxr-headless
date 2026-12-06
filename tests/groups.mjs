// Test groups for the node-openxr test runner (@kirknock/node-openxr-core scripts/run-tests.mjs).
// The browser tests (npm run test:browser) need Chrome: Puppeteer's download or PUPPETEER_EXECUTABLE_PATH.
export const GROUPS = {
  pure: [
    "tests/headless/pane-message-pure.ts",
    "tests/input/physical-input-router-pure.ts",
    "tests/input/virtual-keyboard-message-pure.ts",
    "tests/input/keyboard-layout-pure.ts",
    "tests/hw-inputs/input-ownership-pure.ts",
    "tests/kbd/keyboard-layouts-pure.ts",
    "tests/kbd/keyboard-switcher-factory-pure.ts",
  ],
};
