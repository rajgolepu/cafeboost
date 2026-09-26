/**
 * Post-build: strip `//# sourceMappingURL=…` comments from emitted JS.
 *
 * Why (2026-09-26): production builds emit sourcemaps for Sentry
 * (sourcemap: !!SENTRY_AUTH_TOKEN), the Sentry plugin uploads them and then
 * DELETES the .map files (filesToDeleteAfterUpload — public source must not
 * ship). The `sourceMappingURL` comments stay behind, so DevTools requests
 * every deleted map and spams the console with 404s. Removing the comments
 * after the upload is the clean end state: maps exist only inside Sentry.
 *
 * Runs after `vite build` (the Sentry plugin uploads during the build), so
 * this can never race the upload. No-op when maps weren't generated.
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

const dirs = ["dist/assets", "dist"];
let stripped = 0;
let scanned = 0;

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) { walk(p); continue; }
    if (!p.endsWith(".js") || p.endsWith(".map")) continue;
    scanned++;
    const src = readFileSync(p, "utf8");
    // Remove only the sourceMappingURL comment line (last-line convention).
    const cleaned = src.replace(/\n?\/\/# sourceMappingURL=\S+\.map\s*$/g, "");
    if (cleaned !== src) {
      writeFileSync(p, cleaned);
      stripped++;
    }
  }
}

for (const dir of dirs) walk(dir);
console.log(`strip-source-maps: scanned ${scanned} JS files, stripped ${stripped} sourceMappingURL comment(s)`);
