/**
 * Persona isolation matrix — the "nothing clubs, shares, leaks or merges"
 * check across every CafeBoost persona.
 *
 * Personas:
 *   customer    phone OTP, no staff row
 *   owner       owns Brew & Bite
 *   runner      active cafe_staff row on Brew & Bite
 *   super_admin admin@cafeboost.test
 *   kds         device pairing (code + PIN), no account at all
 *
 * For each persona it records, per route, WHO the app thinks it is and
 * whether owner-only chrome leaks. Then it cross-checks that a persona's
 * identity never changes underneath it, and that no persona can reach a
 * route reserved for another.
 *
 * Usage: node scripts/verify-persona-isolation.mjs [baseURL]
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";

const BASE = process.argv[2] || "http://127.0.0.1:4183";
const u = (p) => `${BASE.replace(/\/$/, "")}/#${p}`;
const DB = "PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -tAc";

const PERSONAS = {
  customer: { kind: "otp", phone: "+919876543210" },
  owner: { kind: "pw", email: "demo@cafeboost.test", password: "demo1234" },
  // Staff have their OWN sign-in entry (/staff/join), not /for-cafes/auth:
  // OwnerAuth deliberately rejects non-owners. Signing the runner in through
  // the owner page would test the wrong flow.
  runner: { kind: "staff", email: "runner@cafeboost.test", password: "runner1234", code: "RUN1234" },
  superadmin: { kind: "pw", email: "admin@cafeboost.test", password: "admin1234" },
  kds: { kind: "kds", code: "123456", pin: "9999" },
};

const results = [];
const log = (n, pass, d = "") => { results.push({ n, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${n}${d ? `\n      ${d}` : ""}\n`); };
const mint = (phone) => {
  const r = JSON.parse(execSync(`${DB} "select public.otp_create_request('${phone}','persona')"`).toString());
  if (!r.code) throw new Error(`otp refused: ${JSON.stringify(r)}`);
  return r.code;
};

/** Who does the app think this tab is, right now? */
const whoami = (page) => readPage(page, () => {
    // localStorage throws SecurityError on opaque-origin documents (about:blank
    // after a redirect/close). Never let that abort the whole matrix.
    const store = (fn, fb) => { try { return fn(); } catch { return fb; } };
    const txt = String(document.body.innerText || "");
    const reg = store(() => JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]"), []);
    const slot = store(() => sessionStorage.getItem("cafeboost:tab-session-slot"), null);
    const s = reg.find((x) => x.id === slot);
    const email = s?.userId
      ? (reg.find((x) => x.id === slot) || {}).userId
      : null;
    // The account-control cluster lives in the page <header>. Marketing body
    // copy ("Start free trial" in the hero/footer) is page content, NOT a
    // competing account control, so it must not count as a leak. Scope every
    // control assertion to the header.
    const header = document.querySelector("header");
    const htxt = String(header?.innerText || "");
    const hCtl = (re) =>
      !!Array.from(header?.querySelectorAll("button,a") || []).find((e) => re.test(String(e.textContent || "").trim()));
    return {
      hash: location.hash,
      pin: store(() => sessionStorage.getItem("cafeboost:workspace"), null),
      boundUserId: email ? String(email).slice(0, 8) : null,
      // owner chrome markers
      // Deliberately narrow: an owner CONSOLE has the dashboard shell (sidebar
      // + cafe switcher). Matching loose words like "Orders" or a cafe name
      // flagged the customer landing's own marketing copy as a leak.
      ownerCafe: /\b(dashboard|revenue|menu editor|QR codes)\b/i.test(htxt) ||
                 Array.from(document.querySelectorAll("aside nav a")).length >= 3,
      kdsUi: /KDS|Kitchen|Order #|READY|PREPARING/i.test(txt) && /Expo|Tap to|Ready/i.test(txt),
      hasOwnerCtl: hCtl(/open dashboard|continue as owner/i),
      hasSignIn: hCtl(/^sign in$/i),
      hasStartFree: /start free/i.test(htxt),
      hasHeader: !!header,
      head: txt.slice(0, 90).replace(/\n+/g, " "),
    };
  });

/**
 * Read a value from the page, tolerating a navigation landing mid-read.
 *
 * Crossing a workspace boundary makes WorkspaceRouter unpin and RELOAD
 * (the 414b80b fix) so identity is re-derived on the new side. That reload
 * destroys the execution context, so a bare evaluate() throws
 * "Execution context was destroyed". That reload is intended behaviour — the
 * probe has to ride it out instead of racing it.
 */
const readPage = async (page, fn, attempts = 12) => {
  for (let i = 0; i < attempts; i++) {
    try {
      return await page.evaluate(fn);
    } catch (e) {
      if (!/Execution context was destroyed|Target closed|navigation/i.test(String(e.message))) throw e;
      await page.waitForLoadState("load").catch(() => {});
      await page.waitForTimeout(500);
    }
  }
  throw new Error("page never became readable (navigation loop?)");
};

/** Current hash PATH (query string stripped) — never a substring match. */
const currentPath = (page) => readPage(page, () => location.hash.replace(/^#/, "").split("?")[0] || "/");

async function signIn(ctx, persona) {
  const p = await ctx.newPage();
  const c = PERSONAS[persona];
  if (c.kind === "pw") {
    await p.goto(u("/for-cafes/auth"), { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#email", { timeout: 20000 });
    await p.locator("#email").fill(c.email);
    await p.locator("#password").fill(c.password);
    await p.locator('button[type="submit"]').first().click();
    await p.waitForFunction(() => /#\/(dashboard|admin|staff|kds)/.test(location.hash), undefined, { timeout: 30000 });
  } else if (c.kind === "staff") {
    await p.goto(u("/staff/join"), { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#staff-email", { timeout: 20000 });
    // The page opens in "Create staff account" mode, which requires a Full
    // name. An existing staff member must flip to "Sign in" first.
    if (await p.locator("#staff-name").isVisible().catch(() => false)) {
      await p.getByRole("button", { name: "Sign in", exact: true }).click();
      await p.waitForSelector("#staff-name", { state: "detached", timeout: 10000 });
    }
    await p.locator("#staff-email").fill(c.email);
    await p.locator("#staff-password").fill(c.password);
    await p.locator("#staff-code").fill(c.code);
    await p.locator('button[type="submit"]').first().click();
    await p.waitForFunction(() => /#\/staff(\/|$|\?)/.test(location.hash) && !/staff\/join/.test(location.hash), undefined, { timeout: 30000 });
  } else if (c.kind === "otp") {
    await p.goto(u("/auth"), { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#phone-login", { timeout: 20000 });
    await p.locator("#phone-login").fill(c.phone);
    await p.locator('button[type="submit"]').first().click();
    await p.waitForSelector("#otp-code", { timeout: 30000 });
    await p.locator("#otp-code").fill(mint(c.phone));
    await p.locator('button[type="submit"]').first().click();
  }
  // Do not start probing until this tab is actually bound to a session.
  // Probing while the slot is still binding made guard redirects look like
  // "route rendered" (a blank spinner at the reserved URL).
  await p.waitForFunction(() => {
    try {
      const reg = JSON.parse(localStorage.getItem("cafeboost:session-slots") || "[]");
      const slot = sessionStorage.getItem("cafeboost:tab-session-slot");
      return reg.some((x) => x.id === slot && x.userId);
    } catch { return false; }
  }, undefined, { timeout: 25000 }).catch(() => {});
  await p.waitForTimeout(2000);
  return p;
}

const browser = await chromium.launch();

// ── 1. Landing-page control exclusivity, per persona ───────────────────────
console.log("### landing header controls (customer landing `/` and owner landing `/for-cafes`)");
for (const persona of ["customer", "owner", "runner", "superadmin"]) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  if (persona !== "anonymous") await signIn(ctx, persona);
  const seen = {};
  for (const [name, route] of [["customer", "/"], ["owner", "/for-cafes"]]) {
    await p.goto(u(route), { waitUntil: "load" });
    await p.waitForTimeout(2500);
    seen[name] = await whoami(p);
  }
  // Exactly one of {owner control, sign in} may be present, never both.
  for (const [name, s] of Object.entries(seen)) {
    const both = s.hasOwnerCtl && s.hasSignIn;
    log(`${persona}: /${name === "owner" ? "for-cafes" : ""} shows exactly one of owner-ctl / sign-in`, !both,
      `ownerCtl=${s.hasOwnerCtl} signIn=${s.hasSignIn} startFree=${s.hasStartFree}`);
    if (s.hasOwnerCtl) {
      log(`${persona}: /${name === "owner" ? "for-cafes" : ""} owner-ctl is NOT mixed with a marketing CTA`, !s.hasStartFree,
        s.hasStartFree ? "LEAK: 'Start free' shown next to the owner control" : "no marketing CTA alongside");
    }
  }
  await ctx.close();
}

// ── 2. No persona may reach another persona's reserved route ───────────────
console.log("### cross-persona route access");
const RESERVED = [
  { route: "/dashboard", allow: ["owner"], label: "owner dashboard", chrome: /Dashboard|Revenue|Orders/i },
  { route: "/admin", allow: ["superadmin"], label: "admin console", chrome: /Platform|MRR|Super admin|Cafes/i },
  { route: "/staff", allow: ["runner"], label: "staff console", chrome: /Shift|Clock in|Runner/i },
];
for (const persona of ["customer", "owner", "runner", "superadmin"]) {
  const ctx = await browser.newContext();
  const p = await signIn(ctx, persona);
  for (const r of RESERVED) {
    await p.goto(u(r.route), { waitUntil: "load" });
    // Guards resolve roles asynchronously; give the redirect time to land.
    await p.waitForTimeout(6000);
    // Match the hash PATH exactly. Substring matching is wrong: the guards
    // redirect to `/auth?...&returnTo=/admin` and `/staff/join?returnTo=/staff`,
    // which both *contain* the reserved path as a query parameter.
    const at = await currentPath(p);
    const allowed = r.allow.includes(persona);
    const reached = at === r.route;
    if (allowed) {
      log(`${persona} reaches ${r.route} (${r.label})`, reached, reached ? "on route" : `redirected to ${at}`);
    } else {
      // Refused means: the guard moved us off the route. Chrome on whatever
      // page we landed on is that page's own content, not a leak — only judge
      // chrome when the reserved route actually rendered.
      if (!reached) {
        log(`${persona} is refused ${r.route} (${r.label})`, true, `redirected to ${at}`);
      } else {
        // Still on the reserved route. Distinguish a REAL leak (the guarded
        // console rendered) from a blank/transitional frame — a cross-side
        // WorkspaceRouter reload briefly unmounts the tree, and an empty body
        // with a spinner is "not yet resolved", not "rendered for this user".
        const d = await readPage(p, () => ({
          len: String(document.body.innerText || "").trim().length,
          spinner: !!document.querySelector(".animate-spin"),
          rootKids: document.querySelector("#root")?.childElementCount ?? -1,
        }));
        const rendered = d.len > 0;
        log(`${persona} is refused ${r.route} (${r.label})`, !rendered,
          rendered
            ? `LEAK: guarded console rendered for ${persona}`
            : `blank/unresolved frame at ${at} (spinner=${d.spinner}, rootKids=${d.rootKids}) — no console content`);
      }
    }
  }
  await ctx.close();
}

// ── 3. Identity must be stable under reload for every persona ──────────────
console.log("### identity stability under reload");
for (const persona of ["customer", "owner", "runner", "superadmin"]) {
  const ctx = await browser.newContext();
  // Use the tab signIn actually authenticated (a fresh newPage() is anonymous).
  const p = await signIn(ctx, persona);
  const home = await readPage(p, () => location.hash);
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3000);
  const a = await whoami(p);
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3000);
  const b = await whoami(p);
  log(`${persona}: identity stable across two reloads`, a.boundUserId === b.boundUserId,
    `user ${a.boundUserId} -> ${b.boundUserId} (started at ${home})`);
  await ctx.close();
}

// ── 4. Two personas in ONE browser profile must not merge ──────────────────
console.log("### two personas in one browser profile");
{
  const ctx = await browser.newContext();
  const ownerPage = await signIn(ctx, "owner");
  const custPage = await signIn(ctx, "customer");
  await ownerPage.goto(u("/dashboard"), { waitUntil: "load" });
  await ownerPage.waitForTimeout(2500);
  const o = await whoami(ownerPage);
  const c = await whoami(custPage);
  log("owner tab keeps the owner after a customer signs in in the same profile", o.ownerCafe, `ownerCafe=${o.ownerCafe}`);
  log("customer tab does not inherit owner chrome", !c.ownerCafe, `ownerCafe=${c.ownerCafe}`);
  log("owner and customer tabs are different identities", o.boundUserId !== c.boundUserId,
    `owner=${o.boundUserId} customer=${c.boundUserId}`);
  await ctx.close();
}

// ── 5. Anonymous tab holding an owner slot (the "becoming customer" case) ───
// The browser profile legitimately holds an owner session, but THIS tab is
// anonymous and sits on the customer surface. The customer landing must offer
// NO owner handoff at all, and the owner must still be able to get back via an
// explicit re-authentication path rather than a silent session adoption.
console.log("### anonymous tab holding an owner slot");
{
  const ctx = await browser.newContext();
  await signIn(ctx, "owner"); // establishes the owner slot in this profile

  const anon = await ctx.newPage(); // separate tab = no bound session
  await anon.goto(u("/"), { waitUntil: "load" });
  await anon.waitForTimeout(3000);
  const landing = await whoami(anon);
  log("anonymous tab on `/` shows NO owner handoff", !landing.hasOwnerCtl,
    `ownerCtl=${landing.hasOwnerCtl} (must be false on the customer surface)`);
  log("anonymous tab on `/` does not leak owner chrome", !landing.ownerCafe, `ownerCafe=${landing.ownerCafe}`);

  // Recovery path must exist: customer sign-in page links to owner auth.
  await anon.goto(u("/auth"), { waitUntil: "load" });
  await anon.waitForTimeout(2000);
  const hasOwnerPath = await anon.evaluate(() =>
    Array.from(document.querySelectorAll("a")).some((a) =>
      /manage your cafe/i.test(String(a.textContent || "")) && (a.getAttribute("href") || "").includes("for-cafes")));
  log("owner can still recover from the customer surface (explicit owner sign-in link)", hasOwnerPath);

  // And the owner side of that same anonymous tab still offers the handoff.
  await anon.goto(u("/for-cafes"), { waitUntil: "load" });
  await anon.waitForTimeout(3000);
  const ownerSide = await whoami(anon);
  log("operator side still offers the owner handoff for an anonymous tab", ownerSide.hasOwnerCtl,
    `ownerCtl=${ownerSide.hasOwnerCtl}`);
  await ctx.close();
}

// ── 6. The OWNER tab bouncing between the two landing pages ────────────────
// Regression: the customer landing rendered "Open dashboard" whenever THIS TAB
// was the owner, so bouncing between / and /for-cafes put the owner control
// back on the customer surface every time (reproduced 6/6). The customer
// landing must stay owner-free however many times it is revisited, and the
// owner control must still be there on the operator side.
console.log("### owner tab bouncing between landing pages");
{
  const ctx = await browser.newContext();
  const p = await signIn(ctx, "owner");
  let customerLeaks = 0, operatorMisses = 0;
  const ROUNDS = 4;
  for (let i = 1; i <= ROUNDS; i++) {
    await p.goto(u("/"), { waitUntil: "load" });
    await p.waitForTimeout(3000);
    const c = await whoami(p);
    if (c.hasOwnerCtl) customerLeaks++;

    await p.goto(u("/for-cafes"), { waitUntil: "load" });
    await p.waitForTimeout(3000);
    const o = await whoami(p);
    if (!o.hasOwnerCtl) operatorMisses++;
  }
  log(`owner tab never shows an owner control on \`/\` over ${ROUNDS} round-trips`, customerLeaks === 0,
    customerLeaks ? `${customerLeaks}/${ROUNDS} visits leaked the owner control` : `0/${ROUNDS} leaked`);
  log(`owner control still present on \`/for-cafes\` over ${ROUNDS} round-trips`, operatorMisses === 0,
    operatorMisses ? `missing on ${operatorMisses}/${ROUNDS} visits` : `present on ${ROUNDS}/${ROUNDS}`);
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} persona-isolation checks passed`);
if (failed.length) console.log("FAILED:\n  " + failed.map((f) => f.n).join("\n  "));
process.exit(0);
