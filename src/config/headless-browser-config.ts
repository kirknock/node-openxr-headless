/**
 * The settings file's "headlessBrowser" section: the panes, the headless
 * Chrome behind them and the web server with their pages.
 *
 *   "headlessBrowser": { "isEnabled": true, "webPort": 5180, "webHost": "127.0.0.1", "webUrl": "" }
 *
 * A field left out keeps its default; a wrong type, a port that isn't a whole
 * number from 1 to 65535, an empty host or a webUrl that isn't an http(s)
 * address is an error. This module imports nothing of the web server (it is
 * loaded before the platform), so DEFAULT_PORT there must stay equal to
 * webPort's default here.
 */

export interface HeadlessBrowserConfigJson {
  /** Whether there are panes at all: false runs no web server, no headless browser and no panes. */
  isEnabled: boolean;
  /** The web server's preferred port; if taken, the next free one. */
  webPort: number;
  /** The address the web server listens on; "0.0.0.0" for other devices. */
  webHost: string;
  /** Show the pages of a server already running there (e.g. npm run web:dev: "http://localhost:5173") and start none; "" starts the app's own. */
  webUrl: string;
}

const DEFAULTS: Readonly<HeadlessBrowserConfigJson> = { isEnabled: true, webPort: 5180, webHost: "127.0.0.1", webUrl: "" };

function field<K extends keyof HeadlessBrowserConfigJson>(json: Record<string, unknown>, key: K, source: string): HeadlessBrowserConfigJson[K] | undefined {
  const value = json[key];
  if (value === undefined) return undefined;
  const expected = typeof DEFAULTS[key];
  if (typeof value !== expected) throw new Error(`${source}: "${key}" must be a ${expected}, got ${JSON.stringify(value)}`);
  if (key === "webPort" && !(Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535)) {
    throw new Error(`${source}: "webPort" must be a whole number from 1 to 65535, got ${JSON.stringify(value)}`);
  }
  if (key === "webHost" && value === "") throw new Error(`${source}: "webHost" must not be empty`);
  if (key === "webUrl" && value !== "" && !isHttpUrl(value as string)) {
    throw new Error(`${source}: "webUrl" must be "" or an http(s) address, got ${JSON.stringify(value)}`);
  }
  return value as HeadlessBrowserConfigJson[K];
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export class HeadlessBrowserConfig implements HeadlessBrowserConfigJson {
  isEnabled: boolean;
  webPort: number;
  webHost: string;
  webUrl: string;

  constructor(fields: Partial<HeadlessBrowserConfigJson> = {}) {
    this.isEnabled = fields.isEnabled ?? DEFAULTS.isEnabled;
    this.webPort = fields.webPort ?? DEFAULTS.webPort;
    this.webHost = fields.webHost ?? DEFAULTS.webHost;
    this.webUrl = fields.webUrl ?? DEFAULTS.webUrl;
  }

  static fromJSON(value: unknown, source = "headlessBrowser"): HeadlessBrowserConfig {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${source}: expected a JSON object`);
    const json = value as Record<string, unknown>;
    return new HeadlessBrowserConfig({
      isEnabled: field(json, "isEnabled", source),
      webPort: field(json, "webPort", source),
      webHost: field(json, "webHost", source),
      webUrl: field(json, "webUrl", source),
    });
  }

  toJSON(): HeadlessBrowserConfigJson {
    return { isEnabled: this.isEnabled, webPort: this.webPort, webHost: this.webHost, webUrl: this.webUrl };
  }
}
