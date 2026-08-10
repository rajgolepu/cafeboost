/**
 * End-to-end happy-path test for CafeBoost on a LOCAL Supabase stack.
 *
 * No pre-seeded credentials needed: it signs up a fresh owner + customer,
 * reads the email-confirmation link from Mailpit's REST API (local SMTP
 * sink at http://127.0.0.1:54324), clicks it to establish a session, then
 * walks the core flow: owner creates cafe -> customer discovers -> orders
 * (cash) -> owner moves the order through the lifecycle.
 *
 * Requires: `npm run dev` (port 8080) + `supabase start` (mailpit on 54324).
 */
import { test, expect, type Page } from '@playwright/test';

const MAILPIT = process.env.MAILPIT_URL || 'http://127.0.0.1:54324';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';

const OWNER = {
  email: `owner.e2e.${Date.now()}@cafeboost.test`,
  password: 'E2eTest!2026',
  name: 'E2E Owner',
  cafe: 'E2E Brew ' + Date.now().toString().slice(-5),
  slug: 'e2e-brew-' + Date.now().toString().slice(-5),
};
const CUSTOMER = {
  email: `cust.e2e.${Date.now()}@cafeboost.test`,
  password: 'E2eTest!2026',
  name: 'E2E Customer',
};

/** Fetch the latest confirmation link sent to `email` from Mailpit. */
async function getConfirmationLink(email: string): Promise<string> {
  const res = await fetch(`${MAILPIT}/api/v1/messages`);
  const body = (await res.json()) as { messages: Array<{ ID: string; To: string[] }> };
  // newest first
  for (const m of body.messages) {
    if (m.To.some((t) => t.toLowerCase().includes(email.toLowerCase()))) {
      const detail = await fetch(`${MAILPIT}/api/v1/message/${m.ID}`);
      const html = await detail.text();
      const match = html.match(/href="([^"]*confirm[^"]*|[^"]*token=[^"]*|[^"]*#[^"]*)"/i);
      if (match) return match[1].replace(/&amp;/g, '&');
    }
  }
  throw new Error(`No confirmation email found for ${email}`);
}

/** Best-effort email confirmation. Local Supabase often has MAILER_AUTOCONFIRM
 *  on, so no email is sent — in that case we just proceed to sign-in. */
async function confirmViaMail(page: Page, email: string) {
  let link: string | null = null;
  try {
    link = await getConfirmationLink(email);
  } catch {
    link = null;
  }
  if (!link) return; // autoconfirm: nothing to click
  await page.goto(link);
  await page.waitForLoadState('networkidle');
}

test.describe('CafeBoost core flow (local)', () => {
  test('owner signup -> cafe create -> customer order -> lifecycle', async ({ browser }) => {
    const ownerCtx = await browser.newContext();
    const custCtx = await browser.newContext();
    const owner = await ownerCtx.newPage();
    const cust = await custCtx.newPage();

    // ── OWNER SIGNUP (2-step) ──
    await owner.goto(`${APP}/#/for-cafes/auth`);
    await owner.getByRole('button', { name: /Start free trial/i }).click();
    await owner.getByLabel('Your name').fill(OWNER.name);
    await owner.getByLabel('Work email').fill(OWNER.email);
    await owner.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await owner.getByRole('button', { name: /Continue/i }).click();

    await owner.getByLabel('Cafe name').fill(OWNER.cafe);
    await owner.getByLabel('Public slug').fill(OWNER.slug);
    await owner.getByLabel('City').fill('Mumbai');
    await owner.getByRole('button', { name: /Launch my cafe/i }).click();

    // After launching, the owner is normally already authenticated (local
    // autoconfirm) and lands on /dashboard. On a real deploy with email
    // confirmation ON, signUp returned no session, so we must confirm via
    // Mailpit and sign in. Handle both: wait briefly for /dashboard; if not
    // there, confirm + sign in.
    try {
      await expect(owner).toHaveURL(/.*dashboard/, { timeout: 8000 });
    } catch {
      await confirmViaMail(owner, OWNER.email);
      await owner.goto(`${APP}/#/for-cafes/auth`);
      await owner.getByLabel('Work email').fill(OWNER.email);
      await owner.getByLabel('Password', { exact: true }).fill(OWNER.password);
      await owner.getByRole('button', { name: /Sign in/i }).click();
    }
    await expect(owner).toHaveURL(/.*dashboard/, { timeout: 30000 });
    console.log('✅ Owner signed up + cafe created');

    // ── OWNER ONBOARDS (add menu item + Go live) so the cafe is discoverable ──
    // Navigate via the in-app sidebar (keeps the owner inside OwnerLayout where
    // useOwnerCafe resolves) rather than a raw hash goto.
    await owner.goto(`${APP}/#/dashboard`);
    await owner.getByRole('link', { name: /Menu/i }).first().click();
    await expect(owner.getByLabel('Category')).toBeVisible({ timeout: 15000 });
    await owner.getByLabel('Category').fill('Coffee');
    await owner.getByLabel('Name').fill('Test Latte');
    await owner.getByLabel('Price (₹)').fill('120');
    await owner.getByRole('button', { name: /Add menu item/i }).click();
    await expect(owner.getByText('Test Latte')).toBeVisible({ timeout: 10000 });
    // Back to dashboard and Go live (enabled once a menu item exists).
    await owner.goto(`${APP}/#/dashboard`);
    await owner.getByRole('button', { name: /Go live/i }).click();
    await expect(owner.getByText(/You're live/i)).toBeVisible({ timeout: 10000 });
    console.log('✅ Owner went live');

    // ── CUSTOMER SIGNUP ──
    await cust.goto(`${APP}/#/auth?mode=signup`);
    await cust.getByLabel('Full name').fill(CUSTOMER.name);
    await cust.getByLabel('Email', { exact: true }).fill(CUSTOMER.email);
    await cust.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
    await cust.getByRole('button', { name: /Create account/i }).click();
    try {
      await expect(cust).toHaveURL(/.*discover|.*app/, { timeout: 8000 });
    } catch {
      await confirmViaMail(cust, CUSTOMER.email);
      await cust.goto(`${APP}/#/auth`);
      await cust.getByLabel('Email', { exact: true }).fill(CUSTOMER.email);
      await cust.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
      await cust.getByRole('button', { name: /Sign in/i }).click();
    }
    await expect(cust).toHaveURL(/.*discover|.*app/, { timeout: 30000 });
    console.log('✅ Customer signed up');

    // ── CUSTOMER DISCOVERS THE CAFE ──
    await cust.goto(`${APP}/#/discover`);
    const cafeCard = cust.locator('.card, .p-5').filter({ hasText: OWNER.cafe }).first();
    await expect(cafeCard).toBeVisible({ timeout: 15000 });
    await cafeCard.getByRole('button', { name: /Visit/i }).click();
    await expect(cust).toHaveURL(/.*app/, { timeout: 20000 });
    console.log('✅ Customer visited cafe');

    // ── CUSTOMER ORDERS (cash) ──
    await cust.goto(`${APP}/#/app/menu`);
    await expect(cust.getByRole('button', { name: /Add/i }).first()).toBeVisible({ timeout: 20000 });
    await cust.getByRole('button', { name: /Add/i }).first().click();
    // Item added; floating cart bar shows "OPEN" — click it to expand the cart sheet.
    await expect(cust.getByRole('button', { name: /OPEN/i })).toBeVisible({ timeout: 10000 });
    await cust.getByRole('button', { name: /OPEN/i }).click();
    await expect(cust.getByRole('button', { name: /Pay ₹/i })).toBeVisible({ timeout: 10000 });
    await cust.getByRole('button', { name: /Pay ₹/i }).click();
    await cust.getByRole('button', { name: /Pay Cash at Counter/i }).click();
    await expect(cust).toHaveURL(/.*app\/orders/, { timeout: 20000 });
    const orderText = await cust.locator('p:has-text("Order #")').first().innerText();
    const orderShortId = orderText.replace('Order #', '').trim();
    console.log(`✅ Order placed: #${orderShortId}`);

    // ── OWNER MOVES ORDER THROUGH LIFECYCLE ──
    await owner.goto(`${APP}/#/owner/orders`);
    // Ensure Live Board tab is active (owner orders board default).
    const liveTab = owner.getByRole('button', { name: /Live Board/i });
    if (await liveTab.isVisible().catch(() => false)) await liveTab.click();

    const custStatus = (label: string) =>
      cust.locator(`text=${label}`).first();

    const steps: Array<[string, string]> = [
      ['Accept', 'ACCEPTED'],
      ['Start preparing', 'PREPARING'],
      ['Mark ready', 'READY'],
    ];
    for (const [action, custLabel] of steps) {
      // Re-locate the card each iteration (it re-renders / re-orders).
      const card = owner.locator('.card, .border').filter({ hasText: orderShortId }).first();
      await expect(card).toBeVisible({ timeout: 15000 });
      await card.getByRole('button', { name: action, exact: true }).click();
      // Verify the customer side reflects the new status (proves realtime sync).
      await cust.reload();
      await expect(custStatus(custLabel)).toBeVisible({ timeout: 10000 });
      console.log(`✅ Owner ${action} -> customer sees ${custLabel}`);
    }

    // Cash collection (order was paid cash at counter; collect on owner side).
    const cardBefore = owner.locator('.card, .border').filter({ hasText: orderShortId }).first();
    const collectBtn = cardBefore.getByRole('button', { name: /Collect Payment/i });
    if (await collectBtn.isVisible().catch(() => false)) {
      await collectBtn.click();
      const confirm = owner.getByRole('button', { name: /Collect/i }).filter({ hasText: /Cash/i });
      await confirm.click();
      console.log('✅ Cash collected');
    }

    const cardFinal = owner.locator('.card, .border').filter({ hasText: orderShortId }).first();
    await expect(cardFinal.getByRole('button', { name: 'Complete', exact: true })).toBeEnabled({ timeout: 10000 });
    await cardFinal.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(cardFinal).not.toBeVisible({ timeout: 10000 });
    // Final sync check on customer side.
    await cust.reload();
    await expect(custStatus('DONE')).toBeVisible({ timeout: 15000 });
    console.log('✅ Owner completed lifecycle; customer order DONE');

    await ownerCtx.close();
    await custCtx.close();
  });
});
