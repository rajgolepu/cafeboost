/**
 * Reproduction of the post-deploy production reports.
 *
 *   R1  A SIGNED-IN CUSTOMER is shown the owner-only "Continue as owner"
 *       control when an owner login exists elsewhere in the same browser.
 *   R2  Owner -> client-side cross-workspace navigation keeps the old slot
 *       binding, so the identity differs from what a full reload resolves.
 *   R3  Owner -> public landing -> reload: is the resolved identity stable?
 *   R4  Find Cafes -> open a cafe -> reload: is the resolved identity stable?
 *
 * Usage: node scripts/repro-postdeploy.mjs [baseURL]
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const OWNER = { email: "demo@cafeboost.test", password: "demo1234" };
const u = (p) => `${BASE.replace(/\/$/, "")}/#${p}`;
const results = [];
const log = (n, pass, d = "") => { results.push({ n, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${n}${d ? `\n      ${d}` : ""}\n`); };

function mint(phone) {
  const r = JSON.parse(execSync(
    `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -tAc "select public.otp_create_request('${phone}','postdeploy')"`,
  ).toString());
  if (!r.code) throw new Error(`otp refused: ${JSON.stringify(r)}`);
  return r.code;
}

async function ownerSignIn(page) {
  await page.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#email", { timeout: 20000 });
  await page.locator("#email").fill(OWNER.email);
  await page.locator("#password").fill(OWNER.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 30000 });
  await page.waitForTimeout(1500);
}
async function customerSignIn(page, phone) {
  await page.goto(u("/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#phone-login", { timeout: 20000 });
  await page.locator("#phone-login").fill(phone);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForSelector("#otp-code", { timeout: 30000 });
  await page.locator("#otp-code").fill(mint(phone));
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(3000);
}

const state = (page) =>
  page.evaluate(() => {
    const el = Array.from(document.querySelectorAll("button,a")).find((e) =>
      /open dashboard|continue as owner|^sign in$/i.test((e.textContent || "").trim()),
    );
    return {
      hash: location.hash,
      control: el ? el.textContent.trim() : null,
      signedIn: !/^sign in$/i.test(el?.textContent?.trim() || "sign in") && el !== undefined,
      pin: sessionStorage.getItem("cafeboost:workspace"),
      slot: sessionStorage.getItem("cafeboost:tab-session-slot"),
    };
  });

const browser = await chromium.launch();

// ── R1: signed-in CUSTOMER + an owner login in the same profile ────────────
{
  const ctx = await browser.newContext();
  const ownerTab = await ctx.newPage();
  await ownerSignIn(ownerTab);                       // creates the operator slot
  const custTab = await ctx.newPage();              // same profile, customer side
  await customerSignIn(custTab, "+919876543210");
  await custTab.goto(u("/"), { waitUntil: "domcontentloaded" });
  await custTab.waitForTimeout(3000);
  const s = await state(custTab);
  log(
    "R1 a SIGNED-IN CUSTOMER is never offered an owner control",
    s.control !== "Continue as owner" && !/continue as owner/i.test(s.control || ""),
    `control="${s.control}"  <-- if "Continue as owner", a customer can see an owner-only control`,
  );

  // And it must not be reachable by clicking either.
  const btn = custTab.locator("button", { hasText: /continue as owner/i }).first();
  if (await btn.count()) {
    await btn.click();
    await custTab.waitForTimeout(5000);
    const after = await state(custTab);
    log("R2 that control does not hand a customer the owner dashboard", !/#\/dashboard/.test(after.hash),
      `landed on ${after.hash}`);
  } else {
    log("R2 that control does not hand a customer the owner dashboard", true, "control absent, nothing to click");
  }
  await ctx.close();
}

// ── R3: owner -> public landing -> reload ──────────────────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p);
  await p.goto(u("/"), { waitUntil: "load" });
  await p.waitForTimeout(3000);
  const first = await state(p);
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3500);
  const after = await state(p);
  log("R3 owner identity on / is STABLE across a reload", first.control === after.control,
    `before=${first.control} after=${after.control} pin=${after.pin}`);
  await ctx.close();
}

// ── R4: Find Cafes -> open a cafe, client-nav vs reload ────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p);
  // Client-side (hash) navigation to the customer app — the reported path.
  await p.evaluate(() => { location.hash = "#/discover"; });
  await p.waitForTimeout(2500);
  const afterClientNav = await state(p);
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3500);
  const afterReload = await state(p);
  log("R4 identity on the customer side is the SAME for client-nav and reload",
    afterClientNav.control === afterReload.control,
    `clientNav=${afterClientNav.control} reload=${afterReload.control} (pin=${afterReload.pin})`);
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log("REPRODUCED: " + failed.map((f) => f.n).join(" | "));
process.exit(0);
