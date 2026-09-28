/**
 * Console / network audit for any CafeBoost deployment (verification aid).
 *
 * Captures, for a list of routes, in a FRESH browser profile:
 *   - console errors/warnings
 *   - uncaught exceptions + unhandled rejections
 *   - failed requests (with net error codes)
 *   - 4xx/5xx responses
 *   - security-policy violations actually observed
 *   - service-worker state and precache consistency
 *   - whether the entry chunk referenced by the served HTML is precached
 *
 * Read-only: navigates public routes only, never signs in, never writes.
 *
 * Usage: node scripts/audit-console.mjs <baseURL> [label]
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] || "https://cafeboost.golepu.in/";
const LABEL = process.argv[3] || BASE;
const ROUTES = ["", "/discover", "/for-cafes", "/auth", "/for-cafes/auth", "/terms", "/privacy"];

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

const console_ = [];
const pageerrors = [];
const rejections = [];
const failed = [];
const bad = [];

page.on("console", (m) => {
  const t = m.text();
  if (m.type() === "error") console_.push(t);
  else if (m.type() === "warning") console_.push("[warn] " + t);
});
page.on("pageerror", (e) => pageerrors.push(e.message));
page.on("requestfailed", (r) => failed.push(`${r.failure()?.errorText}  ${r.url()}`));
page.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()}  ${r.url()}`); });

// Unhandled rejections that are NOT the known Supabase auth-token lock
// contention (already handled app-side in src/lib/auth-lock-noise.ts).
await page.addInitScript(() => {
  window.__rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    window.__rejections.push(String(e.reason?.message ?? e.reason));
  });
});

console.log(`\n############ AUDIT: ${LABEL} ############`);

for (const route of ROUTES) {
  console_.length = 0; pageerrors.length = 0; failed.length = 0; bad.length = 0;
  const url = `${BASE.replace(/\/$/, "")}/#${route}`;
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30000 });
    await page.waitForTimeout(4000);
  } catch (e) {
    console.log(`\n--- ${route || "/"} --- NAV FAILED: ${e.message.slice(0, 120)}`);
    continue;
  }
  const rej = await page.evaluate(() => window.__rejections || []);
  const csp = console_.filter((l) => /Content Security Policy|Refused to (load|execute|connect|apply)/i.test(l));
  const other = console_.filter((l) => !/Content Security Policy|Refused to (load|execute|connect|apply)/i.test(l));
  const layout = console_.filter((l) => /Layout was forced/i.test(l));
  const locks = console_.filter((l) => /LockManager/i.test(l));

  console.log(`\n--- ${route || "/"} ---`);
  if (other.length) { console.log(`  console (${other.length}):`); other.slice(0, 6).forEach((l) => console.log("    · " + l.slice(0, 180))); }
  else console.log("  console: clean");
  if (csp.length) { console.log(`  CSP (${csp.length}):`); csp.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 200))); }
  if (layout.length) console.log(`  LAYOUT-FORCED warning: ${layout.length}`);
  if (locks.length) console.log(`  LOCKMANAGER: ${locks.length}`);
  if (pageerrors.length) { console.log(`  pageerror (${pageerrors.length}):`); pageerrors.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 180))); }
  if (rej.length) { console.log(`  unhandledrejection (${rej.length}):`); rej.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 180))); }
  if (failed.length) { console.log(`  failed requests (${failed.length}):`); failed.slice(0, 6).forEach((l) => console.log("    · " + l.slice(0, 180))); }
  else console.log("  failed requests: none");
  if (bad.length) { console.log(`  4xx/5xx (${bad.length}):`); bad.slice(0, 6).forEach((l) => console.log("    · " + l.slice(0, 180))); }
}

// ── Service worker consistency check ───────────────────────────────────────
console.log("\n--- service worker ---");
const sw = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  const names = await caches.keys();
  let entries = 0;
  for (const n of names) entries += await caches.open(n).then((c) => c.keys()).then((k) => k.length);
  return { hasReg: !!reg, active: reg?.active?.state ?? null, controlled: !!navigator.serviceWorker.controller, caches: names, entries };
});
console.log(`  registered=${sw.hasReg} active=${sw.active} controlled=${sw.controlled}`);
console.log(`  caches=${sw.caches.join(", ")} totalEntries=${sw.entries}`);

// Does the entry chunk the SERVER advertises exist in the precache?
const served = await (await fetch(BASE.replace(/\/$/, "") + "/")).text();
const entry = (served.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/) || [])[0];
const precached = entry
  ? await page.evaluate((u) => caches.match(u).then((r) => !!r), entry)
  : null;
console.log(`  server HTML entry chunk: ${entry}`);
console.log(`  present in cache: ${precached}`);
const swText = await (await fetch(BASE.replace(/\/$/, "") + "/sw.js")).text();
const inManifest = entry ? swText.includes(entry.replace(/^\//, "")) : null;
console.log(`  present in SW precache manifest: ${inManifest}`);

await browser.close();
