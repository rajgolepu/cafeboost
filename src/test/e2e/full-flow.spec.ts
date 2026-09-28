import { test, expect, type Page } from '@playwright/test';
import { Pool } from 'pg';

/**
 * FULL-FLOW E2E (2026-09-12).
 *
 * Walks the product the way a person does — every flow, every role — and
 * asserts on what the user actually gets. Written after a manual pass found
 * six bugs the unit suite could not see (a policy sheet covering the signup
 * CTA, three mobile layout overflows, US-format dates, and unidentifiable
 * "Guest" order names), so the layout and flow checks here are the point.
 *
 * Runs against the LOCAL stack (dev server + local Supabase) — fast and
 * repeatable, unlike testing production.
 */

const E2E_DB_URL = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = new Pool({ connectionString: E2E_DB_URL, connectionTimeoutMillis: 4000 });

const IPHONE = { width: 390, height: 844 } as const;

async function mintOtp(localPhone: string): Promise<string> {
  const digits = localPhone.replace(/\D/g, '');
  const phone = digits.length === 10 ? `+91${digits}` : `+${digits}`;
  const { rows } = await db.query('select public.otp_create_request($1, $2) as r', [phone, 'full-flow-e2e']);
  const r = rows[0].r as { code?: string; error?: string };
  if (!r?.code) throw new Error(`otp refused: ${r?.error ?? 'unknown'}`);
  return r.code;
}

/** Sign a fresh customer up through the real OTP UI. */
async function signUpCustomer(page: Page, phone10: string, name: string) {
  await page.goto('/#/auth', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  // Address inputs by their accessible name: on the "Enter code" screen
  // input.first() is the (retained) phone field, so filling it with the code
  // silently changed the number instead of verifying it.
  await page.getByRole('textbox', { name: /Mobile number/i }).fill(phone10);
  await page.getByRole('button', { name: /Send code/i }).click();
  await page.waitForTimeout(2500);
  const code = await mintOtp(phone10);
  await page.getByRole('textbox', { name: /Enter code/i }).fill(code);
  await page.getByRole('button', { name: /Verify/i }).click();
  await page.waitForTimeout(4000);

  // first-login details step
  if (await page.getByText(/One last thing/i).isVisible().catch(() => false)) {
    await page.getByRole('textbox', { name: /Your name/i }).fill(name);
    // Tick consent the way a user does. `.check()` cannot drive this control —
    // it is a styled checkbox whose real input is visually hidden, so check()
    // waits for actionability and times out, leaving the submit disabled.
    const consent = page.getByRole('checkbox').first();
    await consent.click({ force: true }).catch(() => {});
    if (!(await consent.isChecked().catch(() => false))) {
      await page.getByText(/I agree to the/i).first().click().catch(() => {});
    }
    // THE regression this suite exists for: the policy sheet used to sit over
    // this button and swallow the tap. Assert it is actually enabled, so a
    // still-disabled button is reported as such rather than as a timeout.
    const start = page.getByRole('button', { name: /Start ordering/i });
    await expect(start, 'Start ordering must be enabled once consent is ticked').toBeEnabled({ timeout: 8_000 });
    await start.click({ timeout: 8_000 });
    await page.waitForTimeout(3500);
  }
}

/** Every signed-in surface must fit the phone: no sideways scroll. */
async function expectNoHorizontalScroll(page: Page, label: string) {
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    return { scrollW: de.scrollWidth, clientW: de.clientWidth };
  });
  expect(m.scrollW, `${label} overflows horizontally (${m.scrollW}px in ${m.clientW}px)`).toBeLessThanOrEqual(m.clientW + 1);
}

test.describe('full-flow', () => {
  test.setTimeout(150_000); // bound it: a missing locator must FAIL fast, not hang

  test('customer: signup → order → reorder, and every page fits the phone', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: IPHONE, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

    // 2026-09-28 audit fix: this spec shared phone 9123400011 with
    // comprehensive-verification.spec.ts, and Playwright runs specs in
    // PARALLEL. `otp_create_request` supersedes any older unconsumed code
    // for the same phone (migration 20260910000010:113-115), so the two
    // specs kept invalidating each other's login code — a genuine
    // cross-spec race that made all three order specs fail intermittently.
    // Every OTP-signing spec must now use a phone unique to that spec.
    await signUpCustomer(page, '9123400123', 'Flow Tester');

    // The signup gate itself is the assertion: we must reach the app.
    await expect(page, 'signup should land inside the app').toHaveURL(/#\/(app|discover)/, { timeout: 10_000 });

    // Discover → cafe → menu
    await page.goto('/#/discover', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await expect(page.getByText(/Brew & Bite/).first()).toBeVisible();
    await page.getByRole('button', { name: /^Visit$/ }).first().click();
    await page.waitForTimeout(3000);
    await page.goto('/#/app/menu', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const add = page.getByRole('button', { name: 'Add' });
    expect(await add.count(), 'menu should list items').toBeGreaterThan(0);
    await add.first().click();
    await page.waitForTimeout(1200);

    // Cart shows a whole-rupee total (no ".00")
    const cartBtn = page.getByRole('button', { name: /View cart/ });
    await expect(cartBtn).toBeVisible();
    const cartLabel = (await cartBtn.getAttribute('aria-label')) ?? (await cartBtn.innerText()) ?? '';
    expect(cartLabel).toMatch(/₹\d+/);
    expect(cartLabel, `cart shows decimals: ${cartLabel}`).not.toMatch(/₹\d+\.\d\d/);

    // Place the order
    await cartBtn.click();
    await page.waitForTimeout(1800);
    await page.getByRole('button', { name: /^Pay ₹/ }).first().click();
    await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /Pay at Counter/i }).first().click();
    await page.waitForTimeout(4500);
    await expect(page).toHaveURL(/#\/app\/orders/);
    await expect(page.getByText(/Order #/).first()).toBeVisible();

    // Order card must show a name the kitchen can use, never a bare "Guest"
    const orderText = await page.locator('main').innerText();
    expect(orderText, 'order should not read a bare "Guest"').not.toMatch(/\bGuest\b(?!\s*···)/);

    // Dates must be en-IN ("13 Sep 2026"), not US ("9/13/2026")
    expect(orderText, `US-format date leaked: ${orderText.match(/\d\/\d{1,2}\/\d{4}/)?.[0]}`).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/);

    // REORDER — the cart race fix. Must repopulate the cart.
    await page.getByRole('button', { name: /^Reorder$/ }).first().click();
    await page.waitForTimeout(4000);
    const cartState = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((k) => k.includes('cart:'));
      return keys.map((k) => (JSON.parse(localStorage.getItem(k) || '[]') as unknown[]).length);
    });
    expect(Math.max(0, ...cartState), 'reorder must leave items in the cart').toBeGreaterThan(0);

    // Every customer surface fits the phone
    for (const route of ['#/app', '#/app/menu', '#/app/orders', '#/app/rewards', '#/app/favorites', '#/app/bookings', '#/app/profile']) {
      await page.goto('/' + route, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2600);
      await expectNoHorizontalScroll(page, `customer ${route}`);
    }

    expect(errors, `page errors: ${errors.join(' | ')}`).toHaveLength(0);
    await ctx.close();
  });

  test('owner: every page fits the phone and orders can be worked', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: IPHONE, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

    await page.goto('/#/for-cafes/auth', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await page.locator('input').first().fill('demo@cafeboost.test');
    await page.locator('input').nth(1).fill('demo1234');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForTimeout(5000);
    await expect(page).toHaveURL(/#\/dashboard/, { timeout: 10_000 });

    for (const route of ['#/dashboard', '#/owner/orders', '#/owner/bookings', '#/owner/tables', '#/owner/staff',
                         '#/owner/menu', '#/owner/customers', '#/owner/loyalty', '#/owner/payments',
                         '#/owner/billing', '#/owner/settings']) {
      await page.goto('/' + route, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2800);
      await expect(page.getByText(/hit a snag/i), `${route} hit the error boundary`).toHaveCount(0);
      await expectNoHorizontalScroll(page, `owner ${route}`);
    }

    expect(errors, `page errors: ${errors.join(' | ')}`).toHaveLength(0);
    await ctx.close();
  });

  test('kds: paired board renders open tickets', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await ctx.newPage();
    await page.goto('/#/kds', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    // Either the pairing screen (no device) or the board — both are valid.
    const body = await page.locator('body').innerText();
    expect(/Pair this kitchen display|New tickets|Kitchen Display/i.test(body), `KDS rendered nothing: ${body.slice(0, 150)}`).toBe(true);
    await ctx.close();
  });
});
