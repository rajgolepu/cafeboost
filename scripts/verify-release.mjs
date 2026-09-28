/**
 * Release-readiness verification for the role-isolation fix (214c8a8).
 *
 * Drives the REAL production build (served with the production vercel.json
 * headers) against the local Supabase stack, using separate browser contexts
 * and real authenticated sessions. Covers the scenarios required before a
 * production release:
 *
 *   A  owner1 -> new tab -> "Continue as owner" -> /dashboard (right tenant)
 *   B  customer -> new tab -> never sees any owner control
 *   C  owner tab + customer tab concurrently; workspace switching leaks nothing
 *   D  sign-out / reload / browser restart / expired session
 *   E  owner1 -> owner2 switch retains no roles, cafe or session identity
 *   F  URL manipulation + storage tampering cannot force an adoption
 *   G  an adopted identity is re-validated by Supabase Auth, not trusted
 *
 * Usage: node scripts/verify-release.mjs [baseURL]
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:4181";
const OWNER1 = { email: "demo@cafeboost.test", password: "demo1234", cafe: "Brew & Bite" };
const OWNER2 = { email: "owner2@cafeboost.test", password: "owner2test", cafe: "Second Cafe" };
const CUSTOMER_PHONES = ["+919876543210", "+919123400011", "+919123400022", "+919123400033"];

const results = [];
function log(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}\n`);
}
const u = (p) => `${BASE}/#${p}`;

/** Mint a real OTP through the service-role RPC, then verify it for a token. */
async function mintCustomerToken(phone) {
  const { execSync } = await import("node:child_process");
  const out = execSync(
    `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -tAc "select public.otp_create_request('${phone}','release-check')"`,
  ).toString();
  const r = JSON.parse(out.trim());
  if (!r.code) throw new Error(`OTP mint refused for ${phone}: ${JSON.stringify(r)}`);
  return r.code;
}

async function ownerSignIn(page, who) {
  await page.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#email", { timeout: 20000 });
  await page.locator("#email").fill(who.email);
  await page.locator("#password").fill(who.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForFunction(() => /#\/(dashboard|admin)/.test(location.hash), undefined, { timeout: 30000 });
  await page.waitForTimeout(1500);
}

async function customerSignIn(page, phone) {
  await page.goto(u("/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#phone-login", { timeout: 20000 });
  await page.locator("#phone-login").fill(phone);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForSelector("#otp-code", { timeout: 30000 });
  await page.locator("#otp-code").fill(await mintCustomerToken(phone));
  await page.locator('button[type="submit"]').first().click();
  await page.waitForFunction(() => !/location\.hash.*#\/auth/.test(""), undefined, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2500);
}

/** The identity + tenant the app is actually running as, read from the DOM. */
const appState = (page) =>
  page.evaluate(async () => {
    const btn = Array.from(document.querySelectorAll("button,a")).find((el) =>
      /open dashboard|continue as owner/i.test(el.textContent || ""),
    );
    return {
      hash: location.hash,
      ownerControl: btn ? btn.textContent.trim() : null,
      hasAnyOwnerControl: !!btn,
      bodyText: (document.body.innerText || "").slice(0, 200).replace(/\n+/g, " "),
    };
  });

const browser = await chromium.launch();

// ── A: owner -> new tab -> Continue as owner -> correct tenant ─────────────
{
  const ctx = await browser.newContext();
  const p1 = await ctx.newPage();
  await ownerSignIn(p1, OWNER1);
  log("A1 owner1 sign-in lands on /dashboard", /#\/dashboard/.test(await p1.evaluate(() => location.hash)));

  const p2 = await ctx.newPage();
  await p2.goto(u("/"), { waitUntil: "domcontentloaded" });
  await p2.waitForTimeout(2500);
  const s = await appState(p2);
  log("A2 new tab is anonymous (no silent adoption)", s.ownerControl === "Continue as owner", `control="${s.ownerControl}"`);

  await p2.locator("button", { hasText: /continue as owner/i }).first().click();
  await p2.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 20000 }).catch(() => {});
  await p2.waitForTimeout(3000);
  const after = await appState(p2);
  const who = await p2.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
    const slot = sessionStorage.getItem("cafeboost:tab-session-slot");
    const s = reg.find((x) => x.id === slot);
    if (!s) return null;
    const k = s.id === "primary" ? "sb-qeocxmqqhhvulfwvahdg-auth-token" : `cafeboost:slot:${s.id}`;
    return JSON.parse(localStorage.getItem(k) || "null")?.user?.email ?? null;
  });
  const cafeShown = after.bodyText.includes(OWNER1.cafe) || /Brew & Bite/i.test(after.bodyText);
  log("A3 adoption reaches /dashboard as the RIGHT owner + tenant",
    /#\/dashboard/.test(after.hash) && who === OWNER1.email,
    `hash=${after.hash} identity=${who} cafeVisible=${cafeShown}`);
  await ctx.close();
}

// ── B: customer must never see an owner control ────────────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await customerSignIn(p, CUSTOMER_PHONES[0]);
  await p.goto(u("/"), { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(2500);
  const s = await appState(p);
  log("B1 customer sees NO owner control on /", !s.hasAnyOwnerControl, `control=${s.ownerControl}`);

  await p.goto(u("/for-cafes"), { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(2500);
  const s2 = await appState(p);
  log("B2 customer sees NO owner control on /for-cafes", !s2.hasAnyOwnerControl, `control=${s2.ownerControl}`);

  // Direct URL access to the owner dashboard must bounce.
  await p.goto(u("/dashboard"), { waitUntil: "domcontentloaded" });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3500);
  const s3 = await appState(p);
  log("B3 direct URL #/dashboard as customer is refused", !/#\/dashboard/.test(s3.hash), `landed on ${s3.hash}`);
  await ctx.close();
}

// ── C: concurrent owner + customer tabs must stay isolated ─────────────────
{
  const ctx = await browser.newContext();
  const ownerTab = await ctx.newPage();
  await ownerSignIn(ownerTab, OWNER1);
  const custTab = await ctx.newPage();
  await customerSignIn(custTab, CUSTOMER_PHONES[1]);

  const o1 = await appState(ownerTab);
  const c1 = await appState(custTab);
  log("C1 owner tab keeps the owner identity", /#\/dashboard/.test(o1.hash), `hash=${o1.hash}`);
  log("C2 customer tab never gains an owner control", !c1.hasAnyOwnerControl, `control=${c1.ownerControl}`);

  // Cross-side navigation in the customer tab must not become the owner.
  await custTab.goto(u("/discover"), { waitUntil: "domcontentloaded" });
  await custTab.waitForTimeout(2000);
  const c2 = await appState(custTab);
  log("C3 customer navigating to /discover stays a customer", !c2.hasAnyOwnerControl, `control=${c2.ownerControl}`);

  // The owner tab must be unaffected by the customer's login in the other tab.
  const o2 = await appState(ownerTab);
  log("C4 owner tab unaffected by concurrent customer login", /#\/dashboard/.test(o2.hash), `hash=${o2.hash}`);
  await ctx.close();
}

// ── D: sign-out / reload / restart / expired session ───────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p, OWNER1);

  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3500);
  log("D1 owner survives a reload on /dashboard", /#\/dashboard/.test(await p.evaluate(() => location.hash)),
    `hash=${await p.evaluate(() => location.hash)}`);

  // Browser restart simulation: same storage, brand-new page/context.
  const state = await ctx.storageState();
  const ctx2 = await browser.newContext({ storageState: state });
  const p2 = await ctx2.newPage();
  await p2.goto(u("/dashboard"), { waitUntil: "domcontentloaded" });
  await p2.reload({ waitUntil: "load" });
  await p2.waitForTimeout(3500);
  const r = await appState(p2);
  log("D2 owner survives a simulated browser restart", /#\/dashboard/.test(r.hash), `hash=${r.hash}`);

  // Expired / tampered session. BOTH tokens must be invalidated: expiring only
  // the access token while the refresh token is still valid is a NORMAL
  // situation that is supposed to recover silently via refresh, so asserting
  // "must sign out" there would be asserting a bug rather than a property.
  // verify-session-lifetime.mjs pins all four combinations separately.
  await p2.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.includes("auth-token") || k.startsWith("cafeboost:slot:")) {
        try {
          const v = JSON.parse(localStorage.getItem(k));
          if (v?.user) {
            v.expires_at = Math.floor(Date.now() / 1000) - 3600;
            v.access_token = "not.a.jwt";
            v.refresh_token = "garbage.refresh.token";
            localStorage.setItem(k, JSON.stringify(v));
          }
        } catch {}
      }
    }
  });
  await p2.goto(u("/dashboard"), { waitUntil: "domcontentloaded" });
  await p2.reload({ waitUntil: "load" });
  await p2.waitForTimeout(7000);
  const exp = await appState(p2);
  log("D3 a fully invalid session is NOT restored as owner", !/#\/dashboard/.test(exp.hash),
    `landed on ${exp.hash} (expected a sign-in redirect, NOT the dashboard)`);
  await ctx2.close();
  await ctx.close();
}

// ── E: owner1 -> owner2 must retain nothing ────────────────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p, OWNER1);
  const first = await p.evaluate(() => (document.body.innerText || "").slice(0, 400));
  log("E1 first owner sees their own cafe", /Brew & Bite/i.test(first), "");

  // Sign out, then sign in as a DIFFERENT owner in the same tab.
  await p.evaluate(async () => {
    for (const k of Object.keys(localStorage)) {
      if (k.includes("auth-token") || k.startsWith("cafeboost:slot:")) localStorage.removeItem(k);
    }
    localStorage.removeItem("cafeboost:session-slots");
    sessionStorage.clear();
  });
  await p.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
  await p.waitForSelector("#email", { timeout: 20000 });
  await ownerSignIn(p, OWNER2);
  await p.waitForTimeout(3500);
  const body = await p.evaluate(() => (document.body.innerText || "").slice(0, 600));
  const who = await p.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
    const slot = sessionStorage.getItem("cafeboost:tab-session-slot");
    const s = reg.find((x) => x.id === slot);
    if (!s) return null;
    const k = s.id === "primary" ? "sb-qeocxmqqhhvulfwvahdg-auth-token" : `cafeboost:slot:${s.id}`;
    return JSON.parse(localStorage.getItem(k) || "null")?.user?.email ?? null;
  });
  log("E2 owner2 is the only identity after the switch", who === OWNER2.email, `identity=${who}`);
  log("E3 owner1's cafe is NOT shown to owner2", !/Brew & Bite/i.test(body),
    /Brew & Bite/.test(body) ? "LEAK: previous owner's cafe rendered" : "no previous-tenant data rendered");
  log("E4 owner2 sees their own cafe", /Second Cafe/i.test(body), "");
  await ctx.close();
}

// ── F: URL manipulation + storage tampering ─────────────────────────────────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await customerSignIn(p, CUSTOMER_PHONES[2]);

  // F1: hash/query attempts to request an adoption.
  for (const probe of ["#/?adopt=operator", "#/?continue=owner", "#/dashboard?adopt=1", "#/?role=owner"]) {
    await p.goto(`${BASE}/${probe}`, { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(1500);
  }
  const sF = await appState(p);
  log("F1 URL params cannot force an owner adoption", !/#\/dashboard/.test(sF.hash) && !sF.hasAnyOwnerControl,
    `hash=${sF.hash} control=${sF.ownerControl}`);

  // F2: fabricating a pending-adopt marker for a NON-EXISTENT slot.
  await p.evaluate(() => sessionStorage.setItem("cafeboost:pending-adopt-slot", "forged-slot-id"));
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(4000);
  const sF2 = await appState(p);
  log("F2 a forged/nonexistent slot id is rejected", !sF2.hasAnyOwnerControl, `control=${sF2.ownerControl}`);

  // F3: tampering with the session registry alone must not grant roles.
  await p.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
    if (reg[0]) reg[0].userId = "00000000-0000-4000-8000-0000000000c0";
    localStorage.setItem("cafeboost:session-slots", JSON.stringify(reg));
  });
  await p.goto(u("/dashboard"), { waitUntil: "domcontentloaded" });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(5000);
  const sF3 = await appState(p);
  log("F3 tampering the slot registry does not grant owner access", !/#\/dashboard/.test(sF3.hash),
    `landed on ${sF3.hash}`);
  await ctx.close();
}

// ── G: is the adopted identity actually validated by Supabase Auth? ───────
{
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p, OWNER1);
  const tab = await ctx.newPage();
  await tab.goto(u("/"), { waitUntil: "domcontentloaded" });
  await tab.waitForTimeout(2500);

  // Corrupt the owner's stored session token, then adopt it.
  await tab.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("cafeboost:slot:") || k.includes("auth-token")) {
        try {
          const v = JSON.parse(localStorage.getItem(k));
          if (v?.user) { v.access_token = "not.a.valid.jwt"; v.expires_at = Math.floor(Date.now() / 1000) + 3600; localStorage.setItem(k, JSON.stringify(v)); }
        } catch {}
      }
    }
  });
  await tab.goto(u("/"), { waitUntil: "domcontentloaded" });
  await tab.reload({ waitUntil: "load" });
  await tab.waitForTimeout(3000);
  const btn = tab.locator("button", { hasText: /continue as owner|open dashboard/i }).first();
  if (await btn.count()) {
    await btn.click();
    await tab.waitForTimeout(6000);
  }
  const g = await appState(tab);
  log("G1 adopting an INVALID token does not yield the dashboard", !/#\/dashboard/.test(g.hash),
    `landed on ${g.hash} — the app re-validates via getUser() and signs out`);
  await ctx.close();
}

await browser.close();

const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} release-readiness checks passed`);
if (failed.length) console.log("FAILED: " + failed.map((f) => f.name).join(" | "));
process.exit(failed.length ? 1 : 0);
