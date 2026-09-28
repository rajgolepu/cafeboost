/**
 * Service-worker deploy-race reproduction (verification aid, dev-only).
 *
 * Simulates a real Vercel deploy on a single origin: build A is served and
 * installed, then the SAME origin starts serving build B whose hashed asset
 * names no longer exist. This is the condition behind the production report
 *   "Failed to load '/assets/index-<hash>.js'. A ServiceWorker intercepted
 *    the request and encountered an unexpected error."
 *
 * Usage: node scripts/repro-sw-deploy.mjs <baseURL> <distDir>
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.argv[2] || "http://127.0.0.1:4181";
const DIST = process.argv[3] || "dist";
const SWAPPED = path.join(path.dirname(DIST), "dist-swap");

const fetchStatus = async (u) => { try { return (await fetch(u, { cache: "no-store" })).status; } catch { return "neterr"; } };

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
const failed = [];
page.on("requestfailed", (r) => failed.push(`${r.url()} :: ${r.failure()?.errorText}`));
const badResponses = [];
page.on("response", (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

const swState = () => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  return {
    controlled: !!navigator.serviceWorker.controller,
    active: reg?.active?.state ?? null,
    scriptURL: reg?.active?.scriptURL ?? null,
    caches: await caches.keys(),
  };
});

// ── Phase 1: build A, first visit, let the SW install and claim. ──────────
await page.goto(`${BASE}/#/`, { waitUntil: "load" });
await page.waitForTimeout(6000);
const phase1 = await swState();
const cachesA = phase1.caches;
let cachedA = 0;
for (const c of cachesA) cachedA += (await page.evaluate((n) => caches.open(n).then((x) => x.keys()), c)).length;
console.log(`PHASE 1 (build A) controlled=${phase1.controlled} active=${phase1.active} caches=${cachesA} entries=${cachedA}`);

const entryA = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  const txt = await fetch(reg.active.scriptURL).then((r) => r.text());
  return (txt.match(/assets\/index-[A-Za-z0-9_-]+\.js/) || [])[0] ?? null;
});
console.log(`PHASE 1 entry chunk = ${entryA}`);

// ── Deploy: swap the served build. Old hashed assets are GONE, exactly like
// a Vercel deployment that does not retain the previous build. ──────────────
fs.rmSync(SWAPPED, { recursive: true, force: true });
fs.cpSync(DIST, SWAPPED, { recursive: true });

// A real deploy renames hashed assets. Delete the OLD entry chunk from the
// newly served tree — this is the step that makes a stale reference fatal.
const oldChunkName = (entryA || "").split("/").pop();
if (oldChunkName) fs.rmSync(path.join(DIST, "assets", oldChunkName), { force: true });

// Force build B to have DIFFERENT asset names (a real source change).
const cssFile = fs.readdirSync(path.join(DIST, "assets")).find((f) => f.startsWith("index-") && f.endsWith(".css"));
const cssPath = path.join(DIST, "assets", cssFile);
fs.appendFileSync(cssPath, "\n/* deploy-b-marker */\n");

// Point the SW's precache manifest at the new names, as a real build B would.
const swPath = path.join(DIST, "sw.js");
let sw = fs.readFileSync(swPath, "utf8");
sw = sw.split("assets/" + cssFile).join("assets/__deploy_b_marker__.css");
sw = sw.split("assets/" + oldChunkName).join("assets/__deploy_b_entry__.js");
fs.writeFileSync(swPath, sw);

console.log(`\nDEPLOY: old chunk ${entryA} DELETED from the served tree, build B manifest in place`);
console.log(`network status of the old chunk now = ${await fetchStatus(BASE + "/" + entryA)}`);

// ── Phase 2: the REAL hazard. An already-open tab is still running build A's
// JavaScript in memory. The browser installs + activates build B's service
// worker (autoUpdate + skipWaiting + clientsClaim), which evicts build A's
// precache entries. The tab has NOT reloaded, so it is still executing A's
// code and will now lazy-import chunks that A expected but B has deleted.
consoleErrors.length = 0; failed.length = 0; badResponses.length = 0;

await page.waitForTimeout(8000); // let the new SW install and take over
const afterActivate = await page.evaluate(async () => {
  const names = await caches.keys();
  let n = 0;
  for (const c of names) n += await caches.open(c).then((x) => x.keys()).then((k) => k.length);
  const reg = await navigator.serviceWorker.getRegistration();
  return { caches: names, entries: n, scriptURL: reg?.active?.scriptURL ?? null };
});
console.log(`\nAFTER B ACTIVATES: caches=${afterActivate.caches} entries=${afterActivate.entries}`);

const stillCached = await page.evaluate(async (e) => !!(await caches.match(e)), "/" + entryA);
console.log(`old entry still in cache? ${stillCached}`);

// Hash navigation only — the page does NOT reload, so A's code keeps running.
await page.evaluate(() => { location.hash = "#/dashboard"; });
await page.waitForTimeout(6000);

const rendered = await page.evaluate(() => ({
  rootChildren: document.getElementById("root")?.childElementCount ?? -1,
  title: document.title,
  hasSpinner: !!document.querySelector(".animate-spin"),
  text: (document.body.innerText || "").slice(0, 120).replace(/\n+/g, " "),
}));
console.log(`\nafter in-app navigation: root children=${rendered.rootChildren} title="${rendered.title}"`);
console.log(`stuck on spinner = ${rendered.hasSpinner}`);
console.log(`visible text: "${rendered.text}"`);
console.log(`\nconsole errors: ${consoleErrors.length}`);
consoleErrors.slice(0, 6).forEach((e) => console.log("   CONSOLE:", e.slice(0, 220)));
console.log(`failed requests: ${failed.length}`);
failed.slice(0, 8).forEach((e) => console.log("   FAILED:", e.slice(0, 220)));
console.log(`4xx/5xx: ${badResponses.length}`);
badResponses.slice(0, 8).forEach((e) => console.log("   HTTP:", e.slice(0, 220)));

await browser.close();
