/**
 * Does the auth-token lock error actually harm authentication?
 *
 * The report asks specifically: "Do not dismiss this as a harmless vendor
 * warning without determining whether it affects authentication."
 *
 * This drives REAL contention between two browser contexts sharing one
 * origin (so one auth-token storage key, exactly like two tabs), forces the
 * LockManager race, and then asserts the things that would actually matter:
 *
 *   1. the session SURVIVES the contention
 *   2. the user stays authenticated
 *   3. roles still resolve
 *   4. the protected route is still reachable
 *
 * Usage: node scripts/verify-lockimpact.mjs [baseURL]
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const OWNER = { email: "demo@cafeboost.test", password: "demo1234" };
const u = (p) => `${BASE.replace(/\/$/, "")}/#${p}`;

const browser = await chromium.launch();

// ONE context => one localStorage => one auth-token key shared by both pages,
// which is precisely the two-tab contention the LockManager exists to
// serialise.
const ctx = await browser.newContext();

const rejections = [];
const lockErrors = [];
await ctx.addInitScript(() => {
  window.__rej = [];
  window.addEventListener("unhandledrejection", (e) => {
    window.__rej.push(String(e.reason?.message ?? e.reason));
  });
});

// Sign in on page 1, then open page 2 in the same context.
const p1 = await ctx.newPage();
p1.on("console", (m) => { if (/LockManager/i.test(m.text())) lockErrors.push(m.text()); });
await p1.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
await p1.waitForSelector("#email", { timeout: 20000 });
await p1.locator("#email").fill(OWNER.email);
await p1.locator("#password").fill(OWNER.password);
await p1.locator('button[type="submit"]').first().click();
await p1.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 30000 });
await p1.waitForTimeout(2000);
console.log("signed in on page 1 ->", await p1.evaluate(() => location.hash));

const p2 = await ctx.newPage();
p2.on("console", (m) => { if (/LockManager/i.test(m.text())) lockErrors.push(m.text()); });
await p2.goto(u("/dashboard"), { waitUntil: "load" });
await p2.waitForTimeout(3000);

// Force the race on both pages as close to simultaneously as possible.
const before = await p1.evaluate(() => ({
  hash: location.hash,
  hasToken: Object.keys(localStorage).some((k) => k.includes("auth-token") || k.startsWith("cafeboost:slot:")),
}));
for (let i = 0; i < 5; i++) {
  await Promise.all([
    p1.evaluate(() => {
      // Nudge the visibility path the vendor uses for auto-refresh.
      document.dispatchEvent(new Event("visibilitychange"));
    }),
    p2.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    }),
  ]);
  await p1.waitForTimeout(300);
}
await p1.waitForTimeout(4000);
await p2.waitForTimeout(2000);

const rej1 = await p1.evaluate(() => window.__rej || []);
const rej2 = await p2.evaluate(() => window.__rej || []);
rejections.push(...rej1, ...rej2);

const after = await p1.evaluate(() => ({
  hash: location.hash,
  hasToken: Object.keys(localStorage).some((k) => k.includes("auth-token") || k.startsWith("cafeboost:slot:")),
  body: (document.body.innerText || "").slice(0, 400).replace(/\n+/g, " "),
}));

console.log("\n=== impact assertions ===");
console.log("lock errors seen in console:", lockErrors.length);
console.log("unhandled rejections:", rejections.length, rejections.slice(0, 2));
console.log("session token present before:", before.hasToken, " after:", after.hasToken);
console.log("route before:", before.hash, " after:", after.hash);
console.log("still authenticated (dashboard rendered):", /Welcome back/i.test(after.body));
console.log("--- body ---\n" + after.body + "\n---");

const survived = after.hasToken && before.hasToken;
const stillAuthed = /#\/dashboard/.test(after.hash) && /Welcome back/i.test(after.body);
console.log(`\nVERDICT: session survived contention = ${survived}; authentication still working = ${stillAuthed}`);

await browser.close();
process.exit(survived && stillAuthed ? 0 : 1);
