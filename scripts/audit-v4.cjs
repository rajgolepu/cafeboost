// Full audit with UI-signed-up users
const { chromium } = require('playwright');
const fs = require('fs');

const APP = 'http://127.0.0.1:8080';
const H = (path) => `${APP}/#${path.startsWith('/') ? path : '/' + path}`;

const ROUTES = [
  { name: 'landing', url: '/', role: 'guest' },
  { name: 'discover', url: '/discover', role: 'guest' },
  { name: 'for-cafes-landing', url: '/for-cafes', role: 'guest' },
  { name: 'for-cafes-auth', url: '/for-cafes/auth', role: 'guest' },
  { name: 'auth', url: '/auth', role: 'guest' },
  { name: 'app-home', url: '/app', role: 'customer' },
  { name: 'app-menu', url: '/app/menu', role: 'customer' },
  { name: 'app-orders', url: '/app/orders', role: 'customer' },
  { name: 'app-bookings', url: '/app/bookings', role: 'customer' },
  { name: 'app-favorites', url: '/app/favorites', role: 'customer' },
  { name: 'app-rewards', url: '/app/rewards', role: 'customer' },
  { name: 'app-profile', url: '/app/profile', role: 'customer' },
  { name: 'dashboard', url: '/dashboard', role: 'owner' },
  { name: 'owner-menu', url: '/owner/menu', role: 'owner' },
  { name: 'owner-orders', url: '/owner/orders', role: 'owner' },
  { name: 'owner-qr', url: '/owner/qr', role: 'owner' },
  { name: 'owner-staff', url: '/owner/staff', role: 'owner' },
  { name: 'owner-payments', url: '/owner/payments', role: 'owner' },
];

const CREDS = {
  customer: { email: 'hermes-customer-1781388106688@gmail.com', password: 'TestPass123!' },
  owner:    { email: 'hermes-owner-1781388113173@gmail.com',    password: 'TestPass123!' },
};

async function signIn(page, role) {
  const url = role === 'owner' ? H('/for-cafes/auth') : H('/auth');
  await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CREDS[role].email);
  await page.locator('input#password').fill(CREDS[role].password);
  // Sign in button (the visible one with text "Sign in")
  const btn = page.locator('form button[type="submit"]').filter({ hasText: /Sign in|Log in/i }).first();
  await btn.click();
  await page.waitForTimeout(3500);
  return page.url();
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const auditData = {};

  for (const mode of ['dark', 'light']) {
    console.log(`\n========== MODE: ${mode.toUpperCase()} ==========`);
    auditData[mode] = {};

    const guestCtx  = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const custCtx   = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const ownerCtx  = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });

    // Sign in once per role
    const custSigninPage = await custCtx.newPage();
    const custFinalUrl = await signIn(custSigninPage, 'customer');
    const custOk = !custFinalUrl.includes('/auth');
    console.log(`  customer signed in: ${custOk} → ${custFinalUrl}`);
    await custSigninPage.close();

    const ownerSigninPage = await ownerCtx.newPage();
    const ownerFinalUrl = await signIn(ownerSigninPage, 'owner');
    const ownerOk = !ownerFinalUrl.includes('/for-cafes/auth');
    console.log(`  owner signed in: ${ownerOk} → ${ownerFinalUrl}`);
    await ownerSigninPage.close();

    for (const route of ROUTES) {
      const ctx = route.role === 'customer' ? custCtx : route.role === 'owner' ? ownerCtx : guestCtx;
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      try {
        await page.goto(H(route.url), { waitUntil: 'networkidle', timeout: 15000 });
        await page.waitForTimeout(1500);
        const state = await page.evaluate(() => ({
          url: window.location.href,
          h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().substring(0, 60),
          h1Count: document.querySelectorAll('h1').length,
          hasDarkClass: document.documentElement.classList.contains('dark'),
          bodyTextStart: document.body.innerText.substring(0, 120).replace(/\s+/g, ' ').trim(),
        }));
        await page.screenshot({ path: `/tmp/audit/v3-${mode}-${route.name}.png`, fullPage: false });
        auditData[mode][route.name] = { ...state, errors };
        const ok = state.h1Count > 0;
        console.log(`  ${ok ? '✓' : '✗'} ${route.name.padEnd(22)} → dark=${state.hasDarkClass}  h1="${state.h1}"  errs=${errors.length}`);
      } catch (e) {
        console.log(`  ✗ ${route.name.padEnd(22)} → FAILED: ${e.message.substring(0, 60)}`);
        auditData[mode][route.name] = { error: e.message };
      }
      await page.close();
    }
    await guestCtx.close(); await custCtx.close(); await ownerCtx.close();
  }

  fs.writeFileSync('/tmp/audit/v4-audit.json', JSON.stringify(auditData, null, 2));
  await browser.close();
  console.log('\n✓ Audit v4 complete.');
})();
