/**
 * Focused session-lifetime check (release-readiness follow-up).
 *
 * D3 in verify-release.mjs failed, and the honest question is whether that is
 * an application defect or a flaw in the test. It tampered ONLY expires_at
 * while leaving refresh_token valid — in that case a silent refresh is the
 * CORRECT behaviour, so the test was wrong, not the app.
 *
 * This isolates the two cases that actually matter:
 *   1. access token expired, refresh token VALID   -> must recover (refresh)
 *   2. refresh token ALSO invalid                   -> must sign out, no role
 *   3. access token garbage, refresh token valid    -> must recover
 *   4. both garbage                                  -> must sign out, no role
 *
 * Usage: node scripts/verify-session-lifetime.mjs [baseURL]
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const OWNER = { email: "demo@cafeboost.test", password: "demo1234" };
const u = (p) => `${BASE}/#${p}`;

const results = [];
const log = (name, pass, detail = "") => {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}\n`);
};

async function ownerSignIn(page) {
  await page.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#email", { timeout: 20000 });
  await page.locator("#email").fill(OWNER.email);
  await page.locator("#password").fill(OWNER.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 30000 });
  await page.waitForTimeout(1500);
}

/** Tamper the persisted session in localStorage for this tab's slot. */
async function tamper(page, { expiresAt, accessToken, refreshToken }) {
  await page.evaluate(
    ({ expiresAt, accessToken, refreshToken }) => {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith("cafeboost:slot:") && !k.includes("auth-token")) continue;
        try {
          const v = JSON.parse(localStorage.getItem(k));
          if (!v || !v.user) continue;
          if (expiresAt != null) v.expires_at = expiresAt;
          if (accessToken != null) v.access_token = accessToken;
          if (refreshToken != null) v.refresh_token = refreshToken;
          localStorage.setItem(k, JSON.stringify(v));
        } catch {}
      }
    },
    { expiresAt: expiresAt, accessToken, refreshToken },
  );
}

const onDashboard = (page) => page.evaluate(() => location.hash);

const browser = await chromium.launch();

/** Case helper: sign in, tamper, hard-navigate to /dashboard, report. */
async function scenario(label, tamperOpts, expectOnDashboard) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await ownerSignIn(p);
  await tamper(p, tamperOpts);
  // MUST be a real reload. page.goto() to a URL that differs only in the hash
  // is a same-document navigation: the page never re-boots, the tampered
  // storage is never re-read, and the assertion silently observes the still
  // live post-sign-in session. reload() is the only correct primitive here.
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(9000);
  const hash = await onDashboard(p);
  const passed = expectOnDashboard ? /#\/dashboard/.test(hash) : !/#\/dashboard/.test(hash);
  log(label, passed, `landed on ${hash} (expected ${expectOnDashboard ? "the dashboard" : "a sign-in redirect"})`);
  await ctx.close();
}

const past = Math.floor(Date.now() / 1000) - 3600;
const future = Math.floor(Date.now() / 1000) + 3600;

await scenario(
  "1. access token expired, refresh token VALID -> recovers via refresh",
  { expiresAt: past }, true,
);

await scenario(
  "2. refresh token ALSO invalid -> signs out, no owner role",
  { expiresAt: past, refreshToken: "garbage.refresh.token" }, false,
);

await scenario(
  "3. access token garbage, refresh token VALID -> recovers via refresh",
  { accessToken: "not.a.jwt" }, true,
);

await scenario(
  "4. access AND refresh tokens both garbage -> signs out, no owner role",
  { accessToken: "not.a.jwt", refreshToken: "garbage.refresh.token" }, false,
);

await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} session-lifetime checks passed`);
