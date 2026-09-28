/**
 * Service-worker mid-session version-swap reproduction (verification aid).
 *
 * Phase 1: build A is served, the SW installs and claims a tab.
 * DEPLOY:   the served tree is replaced with build B and A's entry chunk is
 *           deleted, exactly as a Vercel deploy that does not retain old assets.
 * Phase 2: force the browser to install + ACTIVATE build B's worker (the
 *           update check only runs on navigation, so a long-lived tab would
 *           otherwise never see it) while the tab is STILL executing build
 *           A's JavaScript. B's activate() evicts A's precache entries, so
 *           A's next lazy chunk import has nowhere to go.
 *
 * Usage: node scripts/repro-sw-midsession.mjs <baseURL> <distDir>
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.argv[2] || "http://127.0.0.1:4181";
const DIST = process.argv[3] || "dist";
const BACKUP = path.join(path.dirname(DIST), "dist-mid-backup");

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const failed = [];
page.on("requestfailed", (r) => failed.push(`${r.url()} :: ${r.failure()?.errorText}`));

await page.goto(`${BASE}/#/`, { waitUntil: "load" });
await page.waitForTimeout(6000);

const entryA = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  const txt = await fetch(reg.active.scriptURL).then((r) => r.text());
  return (txt.match(/assets\/index-[A-Za-z0-9_-]+\.js/) || [])[0] ?? null;
});
console.log(`PHASE 1: entry chunk = ${entryA}`);

// ── DEPLOY ────────────────────────────────────────────────────────────────
fs.rmSync(BACKUP, { recursive: true, force: true });
fs.cpSync(DIST, BACKUP, { recursive: true });
const oldName = (entryA || "").split("/").pop();
if (oldName) fs.rmSync(path.join(DIST, "assets", oldName), { force: true });

// Build B renames the entry chunk and repoints the precache manifest.
const bEntry = "assets/index-DEPLOYB.js";
const swPath = path.join(DIST, "sw.js");
let sw = fs.readFileSync(swPath, "utf8");
sw = sw.split("assets/" + oldName).join(bEntry);
fs.writeFileSync(swPath, sw);
// B's entry chunk must itself exist for the install to succeed.
fs.writeFileSync(path.join(DIST, "assets", "index-DEPLOYB.js"), "export default 0;\n");
console.log(`DEPLOY: ${entryA} deleted; manifest now points at ${bEntry}`);

// ── Force the update check WITHOUT reloading the document ──────────────────
const before = await page.evaluate(() => window.__swMark);
await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  await reg.update();
});
await page.waitForTimeout(6000);

const after = await page.evaluate(async (oldUrl) => {
  const reg = await navigator.serviceWorker.getRegistration();
  const txt = await fetch(reg.active.scriptURL).then((r) => r.text());
  return {
    activeIsB: txt.includes("index-DEPLOYB.js"),
    oldStillCached: !!(await caches.match("/" + oldUrl.split("/").pop())),
  };
}, entryA);
console.log(`\nAFTER UPDATE: worker is build B = ${after.activeIsB}`);
console.log(`AFTER UPDATE: build A entry still in cache = ${after.oldStillCached}`);

if (after.activeIsB && !after.oldStillCached) {
  console.log("\n>>> Now the tab is still running build A's code, but A's chunks are gone.");
  errors.length = 0; failed.length = 0;
  // A lazy route import: exactly what an old tab does when the user navigates.
  await page.evaluate(() => { location.hash = "#/dashboard"; });
  await page.waitForTimeout(6000);
  console.log(`console errors: ${errors.length}`);
  errors.slice(0, 6).forEach((e) => console.log("   CONSOLE:", e.slice(0, 220)));
  console.log(`failed requests: ${failed.length}`);
  failed.slice(0, 6).forEach((e) => console.log("   FAILED:", e.slice(0, 220)));
  const st = await page.evaluate(() => ({
    root: document.getElementById("root")?.childElementCount ?? -1,
    spinner: !!document.querySelector(".animate-spin"),
    text: (document.body.innerText || "").slice(0, 140).replace(/\n+/g, " "),
  }));
  console.log(`root children=${st.root} stuck_on_spinner=${st.spinner}`);
  console.log(`visible: "${st.text}"`);
} else {
  console.log("\n(mid-session eviction did not occur — B did not take over / A survived)");
}

await browser.close();
