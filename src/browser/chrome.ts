import { existsSync } from "node:fs";

/**
 * The Chrome to launch, first match wins: the one asked for, PUPPETEER_EXECUTABLE_PATH
 * (a host Chromium), the app's bundled one (such as a chrome-headless-shell its
 * package or AppImage ships) if it exists, then undefined: Puppeteer's own
 * download in ~/.cache/puppeteer, as in a development checkout.
 */
export function chromeExecutable(requested?: string, bundled?: string): string | undefined {
  if (requested !== undefined) return requested;
  const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  return bundled !== undefined && existsSync(bundled) ? bundled : undefined;
}
