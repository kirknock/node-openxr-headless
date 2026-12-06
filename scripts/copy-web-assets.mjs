// Copies the web sources' CSS and JSON next to tsc's output in dist/web, which tsc leaves out.
import { cpSync, readdirSync } from "node:fs";
import { join } from "node:path";

for (const entry of readdirSync("web/src", { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && /\.(css|json)$/.test(entry.name)) {
    const from = join(entry.parentPath, entry.name);
    cpSync(from, join("dist/web", from.slice("web/src/".length)));
  }
}
