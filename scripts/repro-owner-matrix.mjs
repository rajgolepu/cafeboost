/**
 * Faithful reproduction of the reported owner/customer confusion.
 *
 * Reports (against the deployed build):
 *   - "customer side still showing open dashboard page after refresh"
 *   - "initially owner behaving as customer if press open dashboard button
 *      (after refresh coming back to normal sign in state)"
 *
 * This walks an OWNER session across every customer-side route, records the
 * control that renders, presses it when it is "Open dashboard", and records
 * both where it lands and WHO the tab is afterwards. It then repeats with a
 * hard reload on each route, because the report specifically mentions
 * refresh.
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const OWNER = { email: "demo@cafeboost.test", password: "demo1234" };
const u = (p) => `${BASE.replace(/\/$/, "")}/#${p}`;

const ROUTES = ["/", "/discover", "/terms", "/app", "/cafe"];

const whoami = (page) =>
  page.evaluate(() => {
    const el = Array.from(document.querySelectorAll("button,a")).find((x) =>
      /open dashboard|continue as owner|^sign in$/i.test(String(x.textContent || "").trim()),
    );
    const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
    const slot = sessionStorage.getItem("cafeboost:tab-session-slot");
    return {
      control: el ? String(el.textContent).trim() : null,
      hash: location.hash,
      pin: sessionStorage.getItem("cafeboost:workspace"),
      slot,
      slotUser: (reg.find((s) => s.id === slot) || {}).userId?.slice(0, 8) ?? null,
      text: (document.body.innerText || "").slice(0, 90).replace(/\n+/g, " "),
    };
  });

const browser = await chromium.launch();
const ctx = await browser.newContext();
const p = await ctx.newPage();

// Owner signs in on the operator side.
await p.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
await p.waitForSelector("#email", { timeout: 20000 });
await p.locator("#email").fill(OWNER.email);
await p.locator("#password").fill(OWNER.password);
await p.locator('button[type="submit"]').first().click();
await p.waitForFunction(() => /#\/dashboard/.test(location.hash), undefined, { timeout: 30000 });
await p.waitForTimeout(1500);
console.log("owner signed in ->", (await whoami(p)).hash, "\n");

for (const route of ROUTES) {
  console.log(`===== ${route} =====`);

  // (a) client-side navigation, no reload
  await p.evaluate((r) => { location.hash = `#${r}`; }, route);
  await p.waitForTimeout(2500);
  const clientNav = await whoami(p);
  console.log(`  client-nav : control="${clientNav.control}" hash=${clientNav.hash} pin=${clientNav.pin} user=${clientNav.slotUser}`);

  // (b) hard reload on the same route
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3000);
  const reloaded = await whoami(p);
  console.log(`  reloaded   : control="${reloaded.control}" hash=${reloaded.hash} pin=${reloaded.pin} user=${reloaded.slotUser}`);

  const same = clientNav.control === reloaded.control && clientNav.slotUser === reloaded.slotUser;
  console.log(`  >>> client-nav and reload AGREE? ${same ? "yes" : "NO  <-- MISMATCH"}`);

  // (c) press the owner control if offered
  if (reloaded.control === "Open dashboard") {
    await p.locator("button, a").filter({ hasText: /^Open dashboard$/i }).first().click();
    await p.waitForTimeout(4500);
    const after = await whoami(p);
    console.log(`  after click: hash=${after.hash} pin=${after.pin} user=${after.slotUser}`);
    console.log(`             text="${after.text}"`);
    console.log(`  >>> still the owner? ${after.slotUser === reloaded.slotUser ? "yes" : "NO  <-- IDENTITY CHANGED"}`);
  } else {
    console.log("  (no 'Open dashboard' to press)");
  }
  // return to the dashboard for the next route
  await p.goto(u("/dashboard"), { waitUntil: "load" });
  await p.waitForTimeout(2000);
  console.log("");
}

await browser.close();
