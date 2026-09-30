import { test, expect, type Page } from '@playwright/test';
import { Pool } from 'pg';

// ── Test-only OTP minting ─────────────────────────────────────────────
// Customer auth is phone-only: the code exists only in the SMS text, so
// an automated test cannot read it from the UI (by design — nothing in
// the response or DOM carries it). For e2e we mint a fresh code through
// the same service-role RPC the otp-send edge function uses, against the
// local dev DB (universal non-secret CLI credentials — same connection
// the vitest integration suites use). The minted code SUPERSEDES the one
// the UI's "Send code" click issued, so the browser verify consumes it
// exactly like a user typing their SMS code.
const E2E_DB_URL =
  process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const e2eDb = new Pool({ connectionString: E2E_DB_URL, connectionTimeoutMillis: 4000 });

async function mintOtpCode(localPhone: string): Promise<string> {
  const digits = localPhone.replace(/\D/g, '');
  const phone = digits.length === 10 ? `+91${digits}` : `+${digits}`;
  const { rows } = await e2eDb.query('select public.otp_create_request($1, $2) as r', [phone, 'e2e-fingerprint']);
  const r = rows[0].r as { code?: string; error?: string };
  if (!r?.code) throw new Error(`otp_create_request refused: ${r?.error ?? 'unknown'}`);
  return r.code;
}

// Credentials are read from environment variables, never committed.
// Configure via CI secrets (Cursor Cloud / GitHub Actions) or a local
// .env.e2e file (gitignored). The previous hardcoded values were
// rotated on 2026-05-20 — do not restore them.
//
// The CUSTOMER signs in via phone OTP (customer auth is phone-only since
// 2026-09-05): E2E_CUSTOMER_PHONE is a 10-digit Indian mobile, and the OTP
// code is minted directly through the otp-send edge function with the
// code read back from the service-role RPC (test-only helper in
// otp_create_request via service key) — no email/password involved.
const CUSTOMER = {
  phone: process.env.E2E_CUSTOMER_PHONE ?? '',
};
const OWNER = {
  email: process.env.E2E_OWNER_EMAIL ?? '',
  pass: process.env.E2E_OWNER_PASSWORD ?? '',
};
const TARGET_CAFE = process.env.E2E_TARGET_CAFE ?? '';

const E2E_CREDS_PRESENT =
  !!CUSTOMER.phone &&
  !!OWNER.email && !!OWNER.pass &&
  !!TARGET_CAFE;

test.describe('Live Order Lifecycle', () => {
  test.skip(
    !E2E_CREDS_PRESENT,
    'E2E_CUSTOMER_PHONE, E2E_OWNER_EMAIL/PASSWORD, and E2E_TARGET_CAFE must be set to run this spec.',
  );

  test('Full Customer to Owner Workflow', async ({ browser }) => {
    // The phone-OTP login alone takes ~10s (SMS send + verify + first-login
    // details step); the full lifecycle across two browser contexts needs
    // more than the 60s config default.
    test.setTimeout(180_000);
    // 1. Setup Isolated Contexts
    const ownerContext = await browser.newContext();
    const customerContext = await browser.newContext();

    const ownerPage = await ownerContext.newPage();
    const customerPage = await customerContext.newPage();

    // ── OWNER: LOGIN ──
    console.log('🚀 Owner: Logging in...');
    await ownerPage.goto('/#/for-cafes/auth');
    await ownerPage.waitForSelector('input[type="email"]', { timeout: 30000 });
    await ownerPage.locator('input[type="email"]').fill(OWNER.email);
    await ownerPage.locator('input[type="password"]').fill(OWNER.pass);
    await ownerPage.locator('button:has-text("Sign in")').click();
    await ownerPage.waitForURL(/.*dashboard/, { timeout: 30000 });
    console.log('✅ Owner: Logged in.');

    // ── CUSTOMER: LOGIN (phone OTP) ──
    console.log('🚀 Customer: Logging in with phone OTP...');
    await customerPage.goto('/#/auth');
    await customerPage.waitForSelector('#phone-login', { timeout: 30000 });
    await customerPage.locator('#phone-login').fill(CUSTOMER.phone);
    await customerPage.getByRole('button', { name: /Send code/i }).click();
    await customerPage.waitForSelector('#otp-code', { timeout: 30000 });

    // Phone-only auth: the code is never in the UI or the HTTP response.
    // E2e runs with the console SMS provider — mint the code directly via
    // the service-role RPC (same path the edge function uses) and consume
    // it in the browser exactly as a user typing their SMS code.
    const otpCode = await mintOtpCode(CUSTOMER.phone);
    await customerPage.locator('#otp-code').fill(otpCode);
    await customerPage.getByRole('button', { name: /Verify & sign in/i }).click();
    // First-time users land on the details step — complete it. The verify
    // round-trip (RPC + generateLink + gotrue exchange) takes several
    // seconds on the local stack; locator.isVisible() does NOT wait, so use
    // waitFor to actually poll for the step to mount.
    const details = customerPage.locator('#full_name');
    const detailsNeeded = await details
      .waitFor({ state: 'visible', timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    if (detailsNeeded) {
      await details.fill('E2E Customer');
      // Signup consent (2026-09-10): the details step requires accepting
      // Terms & Conditions / Privacy Policy before "Start ordering"
      // enables. Tick the checkbox — this is part of the real journey.
      const consent = customerPage.locator('#policy-consent');
      await consent.waitFor({ state: 'visible', timeout: 5000 });
      if (!(await consent.isChecked())) {
        await consent.click({ force: true }); // visually hidden input — style the label, click the input
      }
      await customerPage.getByRole('button', { name: /Start ordering/i }).click();
    }
    await expect(customerPage).toHaveURL(/.*discover|.*app/, { timeout: 30000 });
    console.log('✅ Customer: Logged in.');

    // ── CUSTOMER: PLACE ORDER ──
    // TARGET_CAFE is a slug ("brew-and-bite") but the discover card renders
    // the cafe NAME ("Brew & Bite") — match on the leading name fragment.
    console.log(`🚀 Customer: Picking cafe "${TARGET_CAFE}"...`);
    await customerPage.goto('/#/discover');
    const cafeCard = customerPage.locator('.card, .p-5').filter({ hasText: TARGET_CAFE.split('-')[0] }).first();
    await cafeCard.waitFor({ state: 'visible' });
    await cafeCard.locator('button:has-text("Visit")').click();

    await customerPage.waitForURL(/.*app/, { timeout: 20000 });
    await customerPage.goto('/#/app/menu');
    await customerPage.waitForSelector('button:has-text("Add")', { timeout: 20000 });
    await customerPage.locator('[data-testid="menu-add"]').first().click();

    console.log('🚀 Customer: Proceeding to checkout...');
    // Redesigned FloatingCart: collapsed bar says "View cart" (the "X item"
    // text lives in the expanded sheet, not on the collapsed button).
    await customerPage.getByTestId('view-cart').click();
    await customerPage.getByTestId('pay-online').click();

    console.log('🚀 Customer: Selecting Cash payment...');
    // 2026-09-10 payment gating: Brew & Bite has no cafe Razorpay account
    // configured, so the customer sees "Pay at Counter" only (no UPI).
    await customerPage.waitForSelector('button:has-text("Pay at Counter")', { timeout: 15000 });
    await customerPage.getByTestId('pay-counter').click();

    await customerPage.waitForURL(/.*app\/orders/, { timeout: 20000 });

    // Capture the Order ID from the tracking page
    const orderIdElement = customerPage.getByTestId('order-short-id').first();
    await expect(orderIdElement).toBeVisible({ timeout: 15000 });
    const orderText = await orderIdElement.innerText();
    const orderShortId = orderText.replace('Order #', '').trim();
    console.log(`✅ Customer: Order placed. ID: ${orderShortId}`);

    // ── OWNER: PROCESS ORDER ──
    console.log('🚀 Owner: Opening orders board...');
    await ownerPage.goto('/#/owner/orders');

    // Ensure "Live Board" is active
    const liveBoardTab = ownerPage.getByRole('button', { name: /Live Board/i });
    if (await liveBoardTab.isVisible()) {
        await liveBoardTab.click();
    }

    // Find the specific order card using the Short ID
    console.log(`🚀 Owner: Looking for order #${orderShortId}...`);
    const orderCard = ownerPage.getByTestId('owner-order-card').filter({ hasText: orderShortId }).first();

    // Retry logic for owner board with shorter intervals
    let found = false;
    for (let i = 0; i < 5; i++) {
        try {
            await orderCard.waitFor({ state: 'visible', timeout: 5000 });
            found = true;
            break;
        } catch (e) {
            console.log(`⚠️ Order card not found (Attempt ${i+1}), reloading...`);
            await ownerPage.reload();
            await ownerPage.waitForLoadState('networkidle');
        }
    }

    if (!found) throw new Error(`Failed to find order card for #${orderShortId}`);

    // Flow: Accept -> Start preparing -> Mark ready
    const workflowSteps = [
      { action: 'Accept', testid: 'wf-accepted', nextTestid: 'wf-preparing', nextAction: 'Start preparing', customerStatus: 'ACCEPTED' },
      { action: 'Start preparing', testid: 'wf-preparing', nextTestid: 'wf-ready', nextAction: 'Mark ready', customerStatus: 'PREPARING' },
      { action: 'Mark ready', testid: 'wf-ready', nextTestid: 'wf-completed', nextAction: 'Complete', customerStatus: 'READY' }
    ];

    for (const step of workflowSteps) {
      console.log(`🚀 Owner: Clicking "${step.action}"...`);
      const btn = orderCard.getByTestId(step.testid);
      await btn.click();

      // Wait for the next button to appear on Owner side
      await expect(orderCard.getByTestId(step.nextTestid)).toBeVisible({ timeout: 10000 });

      // Verify Customer side reflects the status (without reload if possible, but reload is safer)
      console.log(`🚀 Verification: Checking customer status is "${step.customerStatus}"...`);
      await customerPage.reload();
      await expect(customerPage.locator(`text=${step.customerStatus}`).first()).toBeVisible({ timeout: 10000 });
    }

    // Cash Collection
    console.log('🚀 Owner: Collecting cash payment...');
    const collectBtn = orderCard.locator('button:has-text("Collect Payment")');
    if (await collectBtn.isVisible()) {
        await collectBtn.click();
        const confirmCollectBtn = ownerPage.locator('button:has-text("Collect")').filter({ hasText: "Cash" });
        await confirmCollectBtn.waitFor({ state: 'visible', timeout: 5000 });
        await confirmCollectBtn.click();

        // Wait for Collect Payment button to disappear
        await expect(collectBtn).not.toBeVisible({ timeout: 10000 });
        console.log('✅ Owner: Cash collected.');
    }

    // Verify "Complete" is now enabled (it was disabled if payment was pending)
    const completeBtn = orderCard.getByTestId('wf-completed');
    await expect(completeBtn).toBeEnabled({ timeout: 5000 });

    console.log('🚀 Owner: Finalizing order (Complete)...');
    await completeBtn.click();

    // Wait for order to disappear from Live Board
    await expect(orderCard).not.toBeVisible({ timeout: 10000 });
    console.log('✅ Owner: Full lifecycle finished.');

    // ── FINAL SYNC VERIFICATION ──
    console.log('🚀 Final Verification: Checking customer view for "Done"...');
    await customerPage.reload();
    await expect(customerPage.locator('text=Done').first()).toBeVisible({ timeout: 15000 });
    console.log('⭐ SUCCESS: Life cycle verified from both ends.');

    await ownerContext.close();
    await customerContext.close();
  });
});


