/**
 * Role-isolation reproduction harness (verification aid, dev-only).
 *
 * Drives the REAL production build (served with vercel.json headers) against
 * the local Supabase stack to reproduce the reported owner/customer
 * isolation failures. Read-only with respect to the database: it signs in as
 * the seeded demo owner and mints an OTP for a throwaway local customer.
 *
 * Usage: node scripts/repro-role-isolation.mjs [baseURL]
 */
import { chromium } from "playwright";
import pg from "pg";

const BASE = process.argv[2] || "http://127.0.0.1:4181";
const DB = process.env.E2E_DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL || "demo@cafeboost.test";
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD || "demo1234";
const CUSTOMER_PHONE = "+919876543210";

const results = [];
const log = (name, pass, detail) => {
  results.push({ name, pass, detail });
  // eslint-disable-next-line no-console
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}\n      ${detail}\n`);
};

const pool = new pg.Pool({ connectionString: DB });
async function mintOtp(phone) {
  const { rows } = await pool.query("select public.otp_create_request($1,$2) as r", [phone, "repro-fp"]);
  if (!rows[0]?.r?.code) throw new Error(`otp mint failed: ${JSON.stringify(rows[0]?.r)}`);
  return rows[0].r.code;
}

const pageUrl = (p) => `${BASE}/#${p}`;

/** Read the app's live auth/role state straight out of the React provider. */
async function readAuthState(page) {
  return page.evaluate(async () => {
    const raw = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
    const registry = JSON.parse(raw("cafeboost:session-slots") || "[]");
    return {
      registry,
      tabSlot: (() => { try { return sessionStorage.getItem("cafeboost:tab-session-slot"); } catch { return null; } })(),
      workspacePin: (() => { try { return sessionStorage.getItem("cafeboost:workspace"); } catch { return null; } })(),
      hash: location.hash,
      // The role the app actually resolved, read from the rendered nav.
      dashboardButton: !!Array.from(document.querySelectorAll("button,a")).find((el) =>
        /open dashboard/i.test(el.textContent || ""),
      ),
    };
  });
}

async function ownerSignIn(page) {
  await page.goto(pageUrl("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#email", { timeout: 20000 });
  await page.locator("#email").fill(OWNER_EMAIL);
  await page.locator("#password").fill(OWNER_PASSWORD);
  await page.locator('button[type="submit"]').click();
  // Hash routing never fires a `load` event, so poll the hash instead.
  await page.waitForFunction(
    () => /#\/(dashboard|admin)/.test(location.hash),
    undefined,
    { timeout: 30000 },
  ).catch(async () => {
    const err = await page.locator("body").innerText().catch(() => "");
    throw new Error(`owner sign-in did not reach /dashboard. hash=${await page.evaluate(() => location.hash)}\npage text: ${err.slice(0, 400)}`);
  });
  await page.waitForTimeout(1500);
}

async function customerSignIn(page) {
  await page.goto(pageUrl("/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#phone-login", { timeout: 20000 });
  await page.locator("#phone-login").fill(CUSTOMER_PHONE);
  await page.locator('button[type="submit"]').click();
  await page.waitForSelector("#otp-code", { timeout: 30000 });
  const code = await mintOtp(CUSTOMER_PHONE);
  await page.locator("#otp-code").fill(code);
  await Promise.all([
    page.waitForFunction(() => !location.hash.includes("/auth") || location.hash.includes("/app"), { timeout: 30000 }),
    page.locator('button[type="submit"]').click(),
  ]);
  await page.waitForTimeout(1500);
}

const browser = await chromium.launch();

// ── Scenario 1: owner signs in on the operator side, then the Dashboard
//    button on the customer landing page must appear AND reach /dashboard.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await ownerSignIn(page);
  const afterLogin = await readAuthState(page);

  await page.goto(pageUrl("/"), { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const onLanding = await readAuthState(page);

  log(
    "S1 owner: Dashboard button visible on customer landing after operator login",
    onLanding.dashboardButton,
    `hash=${onLanding.hash} slot=${onLanding.tabSlot} pin=${onLanding.workspacePin} button=${onLanding.dashboardButton}`,
  );

  if (onLanding.dashboardButton) {
    await page.locator("button", { hasText: /open dashboard/i }).first().click();
    await page.waitForTimeout(3000);
    const after = await readAuthState(page);
    log(
      "S1 owner: clicking Dashboard reaches the OWNER dashboard (not /discover)",
      /#\/dashboard/.test(after.hash),
      `landed on ${after.hash}`,
    );
  }
  log("S1 no unexpected console errors", errors.length === 0, errors.slice(0, 4).join(" | ") || "none");
  await ctx.close();
}

// ── Scenario 2: the SAME owner, in a NEW tab on the customer side.
// ── This is the reported "owner is being treated as a customer" symptom.
{
  const ctx = await browser.newContext();
  const ownerPage = await ctx.newPage();
  await ownerSignIn(ownerPage);

  const freshTab = await ctx.newPage();
  await freshTab.goto(pageUrl("/"), { waitUntil: "domcontentloaded" });
  await freshTab.waitForTimeout(2500);
  const state = await readAuthState(freshTab);
  log(
    "S2a owner: new tab on customer side is NOT silently signed in (security default)",
    !state.dashboardButton,
    `button=${state.dashboardButton} slot=${state.tabSlot} pin=${state.workspacePin}`,
  );

  // The owner must still have an explicit, opt-in way back to their dashboard.
  const adoptBtn = freshTab.locator("button", { hasText: /continue as owner|open dashboard/i }).first();
  const hasAdopt = (await adoptBtn.count()) > 0;
  log(
    "S2b owner: an explicit 'Continue as owner' control is offered instead",
    hasAdopt,
    hasAdopt ? `label="${(await adoptBtn.innerText()).trim()}"` : "no owner control found",
  );

  if (hasAdopt) {
    await adoptBtn.click();
    await freshTab.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 20000 })
      .catch(() => {});
    await freshTab.waitForTimeout(3000);
    const after = await readAuthState(freshTab);
    const email = await freshTab.evaluate(() => {
      const slot = sessionStorage.getItem("cafeboost:tab-session-slot");
      const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
      const s = reg.find((x) => x.id === slot);
      if (!s) return null;
      const k = s.id === "primary" ? "sb-qeocxmqqhhvulfwvahdg-auth-token" : `cafeboost:slot:${s.id}`;
      try { return JSON.parse(localStorage.getItem(k))?.user?.email ?? null; } catch { return null; }
    });
    log(
      "S2c owner: clicking it adopts the owner identity and lands on /dashboard",
      /#\/dashboard/.test(after.hash) && email === OWNER_EMAIL,
      `hash=${after.hash} adoptedIdentity=${email}`,
    );
  }
  await ctx.close();
}

// ── Scenario 3: a pure CUSTOMER must never see the Dashboard button.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await customerSignIn(page);
  await page.goto(pageUrl("/"), { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const state = await readAuthState(page);
  log(
    "S3 customer: Dashboard button is hidden on the customer landing page",
    !state.dashboardButton,
    `button=${state.dashboardButton} slot=${state.tabSlot} pin=${state.workspacePin}`,
  );
  await ctx.close();
}

// ── Scenario 4: identity switch OWNER -> CUSTOMER in the same tab must not
//    leave privileged nav visible while the new roles are still resolving.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await ownerSignIn(page);
  await page.goto(pageUrl("/"), { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  const asOwner = await readAuthState(page);

  // Sign out, then sign in as the customer in the same tab.
  await page.evaluate(async () => {
    const sb = (await import("/assets/index-CbHxeYUn.js").catch(() => null));
    void sb;
  }).catch(() => {});

  await page.goto(pageUrl("/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  // Hard sign-out through the app's own control if present, else storage.
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.includes("auth-token") || k.startsWith("cafeboost:slot:")) localStorage.removeItem(k);
    }
    localStorage.removeItem("cafeboost:session-slots");
  });
  await customerSignIn(page);
  await page.goto(pageUrl("/"), { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const asCustomer = await readAuthState(page);
  log(
    "S4 switch owner->customer: no owner Dashboard button survives the switch",
    !asCustomer.dashboardButton,
    `asOwner=${asOwner.dashboardButton} -> asCustomer=${asCustomer.dashboardButton} slot=${asCustomer.tabSlot}`,
  );
  await ctx.close();
}

await browser.close();
await pool.end();

const failed = results.filter((r) => !r.pass);
// eslint-disable-next-line no-console
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
