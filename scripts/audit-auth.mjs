/**
 * Authenticated console audit for owner + customer routes (verification aid).
 *
 * Targets the two issues that could only appear with a real session:
 *   - aborted /rest/v1 requests on /owner/orders
 *   - "Layout was forced before the page was fully loaded"
 *
 * For every owner route it records failed requests with their net error codes
 * and whether the order-count queries eventually produced data (to separate
 * "an aborted request was logged" from "a query actually failed").
 *
 * Usage: node scripts/audit-auth.mjs [baseURL]
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const OWNER = { email: "demo@cafeboost.test", password: "demo1234" };
const u = (p) => `${BASE.replace(/\/$/, "")}/#${p}`;

const OWNER_ROUTES = [
  "/dashboard", "/owner/orders", "/owner/bookings", "/owner/menu",
  "/owner/customers", "/owner/tables", "/owner/staff", "/owner/settings",
];

function mint(phone) {
  const out = execSync(
    `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -tAc "select public.otp_create_request('${phone}','auth-audit')"`,
  ).toString();
  const r = JSON.parse(out.trim());
  if (!r.code) throw new Error(`otp refused: ${JSON.stringify(r)}`);
  return r.code;
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

const failed = [];
const bad = [];
const consoleLines = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") consoleLines.push(`[${m.type()}] ${m.text()}`); });
page.on("requestfailed", (r) => failed.push(`${r.failure()?.errorText}  ${r.url().replace(BASE, "")}`));
page.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()}  ${r.url().replace(BASE, "")}`); });

// Owner sign-in
await page.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
await page.waitForSelector("#email", { timeout: 20000 });
await page.locator("#email").fill(OWNER.email);
await page.locator("#password").fill(OWNER.password);
await page.locator('button[type="submit"]').first().click();
await page.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 30000 });
console.log(`owner signed in -> ${await page.evaluate(() => location.hash)}\n`);

for (const route of OWNER_ROUTES) {
  failed.length = 0; bad.length = 0; consoleLines.length = 0;
  await page.goto(u(route), { waitUntil: "load" });
  await page.waitForTimeout(5000);
  // Stay a while to let the 20s refetchInterval tick and produce aborts.
  await page.waitForTimeout(22000);

  const layout = consoleLines.filter((l) => /Layout was forced/i.test(l));
  const aborts = failed.filter((l) => /ERR_ABORTED/i.test(l));
  const otherFailed = failed.filter((l) => !/ERR_ABORTED/i.test(l));
  const otherConsole = consoleLines.filter((l) => !/Layout was forced/i.test(l));

  // Did the owner-order counts actually resolve (i.e. is the page usable)?
  let countsOk = null;
  if (route === "/owner/orders") {
    countsOk = await page.evaluate(() => {
      const t = document.body.innerText || "";
      return { hasOrders: t.length > 200, spinner: !!document.querySelector(".animate-spin") };
    });
  }

  console.log(`--- ${route} ---`);
  console.log(`  aborted (ERR_ABORTED): ${aborts.length}`);
  aborts.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 150)));
  console.log(`  other failed: ${otherFailed.length}`);
  otherFailed.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 150)));
  console.log(`  4xx/5xx: ${bad.length}`);
  bad.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 150)));
  console.log(`  layout-forced warning: ${layout.length}`);
  console.log(`  other console: ${otherConsole.length}`);
  otherConsole.slice(0, 4).forEach((l) => console.log("    · " + l.slice(0, 160)));
  if (countsOk) console.log(`  page usable: content=${countsOk.hasOrders} stuckSpinner=${countsOk.spinner}`);
  console.log();
}

// ── Does an abort actually break a query? Re-run the counts and wait. ─────
console.log("--- abort impact check: do owner order counts still resolve? ---");
await page.goto(u("/owner/orders"), { waitUntil: "load" });
await page.waitForTimeout(3000);
failed.length = 0;
await page.waitForTimeout(25000);
const abortCount = failed.filter((l) => /ERR_ABORTED/i.test(l)).length;
const realFailures = failed.filter((l) => !/ERR_ABORTED/i.test(l)).length;
const stillWorking = await page.evaluate(() => {
  const t = document.body.innerText || "";
  return { rendered: t.length > 200, hasErrorCard: /something went wrong|error/i.test(t.slice(0, 300)) };
});
console.log(`  aborts during 25s window: ${abortCount}`);
console.log(`  real failures: ${realFailures}`);
console.log(`  page still rendered: ${stillWorking.rendered}, error card: ${stillWorking.hasErrorCard}`);

await browser.close();
