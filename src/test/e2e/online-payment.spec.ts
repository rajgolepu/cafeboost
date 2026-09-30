import { test, expect, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { createHmac } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * ONLINE-PAYMENT E2E (2026-09-30) — the real Razorpay money path.
 *
 * Drives the full live-test-mode flow against the LOCAL stack the way a
 * customer does: menu → cart → "Pay with UPI" → real Razorpay checkout →
 * simulated success → client verify → DB capture. Then replays a faithful,
 * correctly-signed `payment.captured` webhook against the LOCAL edge
 * function and asserts the idempotency contract (no double refund, one
 * attempt row) — the exact verify/webhook race that production exercises.
 *
 * Razorpay test-mode notes (verified live, twice):
 *  - `4111 1111 1111 1111` is rejected as an INTERNATIONAL card on INR
 *    accounts. That failure is load-bearing here: the retry screen it
 *    produces exposes the "Pay with Google Pay UPI" button whose test-mode
 *    flow auto-succeeds. Do not "fix" the card number.
 *  - The checkout's card fields are PCI iframes that ignore synthetic
 *    clicks; focus them via evaluate() and type through the real keyboard.
 *
 * Gated: runs only when RUN_RZP_E2E=1 AND the local stack is reachable —
 * it needs local edge functions (create-order/verify/webhook), a local DB,
 * and test-mode Razorpay keys.
 */

const DB_URL = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });
const FUNCTIONS_URL = process.env.E2E_FUNCTIONS_URL ?? 'http://127.0.0.1:54321';
// E2E_TARGET_CAFE is a cafe NAME ("Brew & Bite") in .env.e2e — resolve it to
// the slug once so DB ops and navigation agree.
const TARGET_NAME = process.env.E2E_TARGET_CAFE ?? 'Brew & Bite';

async function resolveTarget(): Promise<{ slug: string; name: string }> {
  const { rows } = await db.query(
    `select slug, name from cafes where name = $1 or slug = $1 limit 1`,
    [TARGET_NAME],
  );
  if (!rows[0]) throw new Error(`target cafe not found: ${TARGET_NAME}`);
  return rows[0] as { slug: string; name: string };
}

function readTestKeys(): { keyId: string; keySecret: string } | null {
  if (process.env.RAZORPAY_TEST_KEY_ID && process.env.RAZORPAY_TEST_KEY_SECRET) {
    return { keyId: process.env.RAZORPAY_TEST_KEY_ID, keySecret: process.env.RAZORPAY_TEST_KEY_SECRET };
  }
  const envPath = resolve(process.cwd(), 'supabase/functions/.env');
  if (!existsSync(envPath)) return null;
  const env = readFileSync(envPath, 'utf8');
  const keyId = /^RAZORPAY_KEY_ID=(.+)$/m.exec(env)?.[1]?.trim();
  const keySecret = /^RAZORPAY_KEY_SECRET=(.+)$/m.exec(env)?.[1]?.trim();
  if (!keyId || !keySecret || !keyId.startsWith('rzp_test_')) return null;
  return { keyId, keySecret };
}

async function mintOtp(phone10: string): Promise<string> {
  const digits = phone10.replace(/\D/g, '');
  const phone = digits.length === 10 ? `+91${digits}` : `+${digits}`;
  const { rows } = await db.query('select public.otp_create_request($1, $2) as r', [phone, 'rzp-e2e']);
  const r = rows[0].r as { code?: string; error?: string };
  if (!r?.code) throw new Error(`otp refused: ${r?.error ?? 'unknown'}`);
  return r.code;
}

async function poll<T>(fn: () => Promise<T | null>, timeoutMs: number, everyMs = 1000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error('poll timeout');
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** Ensure the target cafe has test keys + a webhook secret; return the secret. */
async function ensureCafePaymentAccount(slug: string): Promise<string> {
  const keys = readTestKeys();
  if (!keys) throw new Error('Razorpay test keys unavailable (RUN_RZP_E2E without keys?)');
  const webhookSecret = `whsec_e2e_${Date.now()}`;
  const res = await db.query(
    `insert into cafe_payment_accounts (cafe_id, razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret)
     select id, $2, $3, $4 from cafes where slug = $1
     on conflict (cafe_id) do update
       set razorpay_key_id = $2, razorpay_key_secret = $3, razorpay_webhook_secret = $4, configured_at = now()
     returning cafe_id`,
    [slug, keys.keyId, keys.keySecret, webhookSecret],
  );
  if (!res.rows[0]) throw new Error(`payment account upsert matched no cafe (slug=${slug})`);
  return webhookSecret;
}

async function loginCustomer(page: Page): Promise<void> {
  const phone10 = `9${Math.floor(100000000 + Math.random() * 899999999)}`; // unique 10-digit per run
  await page.goto('/#/auth', { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: /Mobile number/i }).fill(phone10);
  await page.getByRole('button', { name: /Send code/i }).click();
  await page.waitForTimeout(2000);
  const code = await mintOtp(phone10);
  await page.getByRole('textbox', { name: /Enter code/i }).fill(code);
  await page.getByRole('button', { name: /Verify/i }).click();
  await page.waitForTimeout(3500);
  // first-login details step (new user every run)
  const nameField = page.locator('#full_name');
  if (await nameField.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false)) {
    await nameField.fill('RZP E2E Customer');
    const consent = page.locator('#policy-consent');
    await consent.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    if ((await consent.isChecked().catch(() => false)) === false) await consent.click({ force: true }).catch(() => {});
    await page.getByRole('button', { name: /Start ordering/i }).click();
  }
  await expect(page).toHaveURL(/#\/(app|discover)/, { timeout: 20000 });
}

const RZP_FRAME = 'iframe';

test.describe('Online Payment (Razorpay test mode)', () => {
  test.skip(!process.env.RUN_RZP_E2E, 'RUN_RZP_E2E=1 + local stack + test keys required.');

  test('customer pays online → verify → webhook replay is idempotent', async ({ page }) => {
    test.setTimeout(240_000);
    const { slug, name } = await resolveTarget();
    const webhookSecret = await ensureCafePaymentAccount(slug);

    // ── customer: login → cafe → cart → checkout ──
    // Navigate the way customers do (Discover → "Visit"): a raw goto of
    // /cafe/:slug right after a fresh signup races the session-slot
    // adoption and lands on "Cafe not found" (noted as a follow-up bug —
    // QR-code revisits for brand-new customers may hit the same race).
    await loginCustomer(page);
    await page.goto('/#/discover', { waitUntil: 'domcontentloaded' });
    const cafeCard = page.locator('.card, .p-5').filter({ hasText: name.split(' ')[0] }).first();
    await cafeCard.waitFor({ state: 'visible', timeout: 15000 });
    await cafeCard.locator('button:has-text("Visit")').click();
    await page.waitForURL(/.*app/, { timeout: 20000 });
    await page.goto('/#/app/menu', { waitUntil: 'domcontentloaded' });
    // data-testid contract (2026-09-30 redesign prep): labels may change in
    // the UI redesign, testids may not.
    await page.getByTestId('menu-add').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.getByTestId('menu-add').first().click();
    await page.waitForTimeout(600);
    await page.getByTestId('view-cart').click();
    await page.waitForTimeout(800);
    // was: /^Pay ₹/ label regex — currency symbol in a label is exactly the
    // brittleness the testid contract removes.
    await page.getByTestId('pay-online').click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: /Pay with UPI/i }).click();
    // edge function creates the order, then the Razorpay modal mounts
    await page.waitForTimeout(5000);

    // ── Razorpay checkout (PCI iframe): domestic test card → mock bank ──
    // 4100 2800 0000 1007 is Razorpay's DOMESTIC Visa success card (4111…
    // is rejected as international on INR accounts). The mock bank page
    // (any frame depth) completes the payment: OTP ≥4 digits + Success.
    const frame = page.frameLocator(RZP_FRAME);
    const cardNumber = frame.getByRole('textbox', { name: 'Card Number' });
    // The checkout renders variably (UPI-QR first, options below the fold);
    // nudge the Cards method until its form is genuinely open.
    await page.waitForSelector('iframe', { state: 'attached', timeout: 30000 });
    for (let opened = false, i = 0; !opened && i < 4; i++) {
      opened = await cardNumber.isVisible().catch(() => false);
      if (opened) break;
      await frame
        .getByRole('button', { name: /^Cards/ })
        .first()
        .evaluate((el) => (el as HTMLElement).click())
        .catch(() => {});
      await page.waitForTimeout(2500);
    }
    await cardNumber.waitFor({ state: 'visible', timeout: 15000 });

    // PCI fields ignore synthetic clicks; focus via evaluate and type
    // through the real keyboard, then VERIFY the value landed (Razorpay
    // reformats with spaces) — retry once if the keystrokes went astray.
    const typeInto = async (name: string, text: string) => {
      const field = frame.getByRole('textbox', { name });
      await field.waitFor({ state: 'visible', timeout: 10000 });
      for (let attempt = 0; attempt < 2; attempt++) {
        await field.evaluate((el) => (el as HTMLElement).focus());
        await page.keyboard.type(text, { delay: 30 });
        await page.waitForTimeout(300);
        // Razorpay reformats as you type ("12 / 29") — compare digits only.
        const actual = ((await field.evaluate((el) => (el as HTMLInputElement).value)) ?? '').replace(/\D/g, '');
        if (actual === text.replace(/\D/g, '')) return;
        await field.evaluate((el) => {
          (el as HTMLInputElement).value = '';
          (el as HTMLElement).focus();
        });
      }
      throw new Error(`could not type into "${name}"`);
    };
    await typeInto('Card Number', '4100280000001007');
    await typeInto('MM / YY', '1229');
    await typeInto('CVV', '123');
    await frame.getByRole('button', { name: 'Continue' }).evaluate((el) => (el as HTMLElement).click());
    await page.waitForTimeout(1800);
    // email is demanded on first card use (name is prefilled by Razorpay) —
    // but not on every render, so branch on its presence.
    const emailField = frame.getByPlaceholder('Enter Email');
    if (await emailField.isVisible().catch(() => false)) {
      await emailField.evaluate((el) => (el as HTMLElement).focus());
      await page.keyboard.type('rzp-e2e@example.com', { delay: 20 });
      await frame.getByRole('button', { name: 'Continue' }).evaluate((el) => (el as HTMLElement).click());
      await page.waitForTimeout(1800);
    }
    const maybeLater = frame.getByRole('button', { name: 'Maybe later' });
    if (await maybeLater.count()) await maybeLater.evaluate((el) => (el as HTMLElement).click());

    // ── mock bank page: it is a FULL-PAGE navigation (not an iframe) with
    // plain Success/Failure buttons — verified from the failure screenshot.
    // Keep really clicking any visible Success button (cross-frame) until
    // the DB shows the capture; never report success on a swallowed click.
    let clickedOnce = false;
    const clickErrors: string[] = [];
    const order = await poll(async () => {
      const paid = await db.query(
        `select o.id::text, o.payment_status, o.razorpay_payment_id
         from orders o join cafes c on c.id = o.cafe_id
         where c.slug = $1 order by o.created_at desc limit 1`,
        [slug],
      );
      if (paid.rows[0]?.payment_status === 'paid') return paid.rows[0];
      // The mock bank opens as a SECOND PAGE (full-page redirect popup),
      // not a frame — scan every page in the context, every frame in it.
      for (const p of page.context().pages()) {
        for (const f of p.frames()) {
          const btn = f.getByRole('button', { name: /^Success/i }).first();
          if (await btn.isVisible().catch(() => false)) {
            try {
              await btn.click({ timeout: 3000 });
              clickedOnce = true;
            } catch (e) {
              clickErrors.push(`[${f.url().slice(0, 60)}] ${(e as Error).message.slice(0, 140)}`);
            }
          }
        }
      }
      if (clickErrors.length > 6) clickErrors.splice(0, clickErrors.length - 6);
      return null;
    }, 120_000, 2000).catch((e) => {
      const pages = page.context().pages().map((p) => p.url().slice(0, 90));
      throw new Error(
        `${(e as Error).message}\npages: ${JSON.stringify(pages)}\nclickedOnce=${clickedOnce}\nclickErrors=${JSON.stringify(clickErrors, null, 1)}`,
      );
    });
    if (!clickedOnce) {
      // The DB capture below is the source of truth (repo law). Some mock-bank
      // renders auto-complete without a Success click (observed 2 of 3 runs
      // 2026-09-30: order PAID + "Payment received", loop never saw the
      // button). The click was only ever a means to the capture.
      console.warn('mock bank Success click not observed — capture verified via DB instead');
    }
    const paymentId = order.razorpay_payment_id as string;
    expect(paymentId, 'captured payment id must exist').toMatch(/^pay_/);

    // ── app reflects it ──
    await expect(page.getByText(/^PAID$/).first()).toBeVisible({ timeout: 30000 });

    const events = await db.query(
      `select event from payment_attempts where order_id = $1 order by created_at`,
      [order.id],
    );
    const names = events.rows.map((r) => r.event as string);
    expect(names).toContain('order.created');
    expect(names).toContain('capture');
    expect(names).toContain('client.verify');

    // ── webhook replay (the verify/webhook race): signed, faithful body ──
    const amountPaise = await db.query(`select round(total_amount * 100)::int as p from orders where id = $1`, [order.id]);
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: (await db.query(`select razorpay_order_id from orders where id = $1`, [order.id])).rows[0].razorpay_order_id,
            amount: amountPaise.rows[0].p,
            method: 'upi',
            status: 'captured',
            notes: { cafe_order_id: order.id },
          },
        },
      },
    });
    const sig = createHmac('sha256', webhookSecret).update(body).digest('hex');
    const whRes = await fetch(`${FUNCTIONS_URL}/functions/v1/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
      body,
    });
    expect(whRes.status).toBe(200);

    // replay is idempotent: one payment.captured row, order stays paid, NO refund
    await poll(async () => {
      const { rows } = await db.query(
        `select event from payment_attempts where order_id = $1 and event = 'payment.captured'`,
        [order.id],
      );
      return rows.length >= 1 ? rows.length : null;
    }, 15000);
    const final = await db.query(
      `select payment_status, (select count(*) from payment_attempts where order_id = $1 and event = 'payment.captured') as captured_rows
       from orders where id = $1`,
      [order.id],
    );
    expect(final.rows[0].payment_status).toBe('paid');
    expect(Number(final.rows[0].captured_rows)).toBe(1);
    const refunds = await db.query(
      `select count(*)::int as n from payment_attempts where order_id = $1 and event = 'double_payment.auto_refund'`,
      [order.id],
    );
    expect(refunds.rows[0].n).toBe(0);
  });
});
