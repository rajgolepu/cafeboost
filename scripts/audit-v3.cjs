// Full visual + functional audit
// 1. HashRouter URLs (/#/auth, not /auth)
// 2. Real signin via UI
// 3. Every page, both themes, with proper role
const { chromium } = require('playwright');
const fs = require('fs');

const APP = 'http://127.0.0.1:8080';
const H = (path) => `${APP}/#${path.startsWith('/') ? path : '/' + path}`;

const ROUTES = [
  { name: 'landing', url: '/', role: 'guest' },
  { name: 'customer-landing', url: '/customer', role: 'guest' },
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
  customer: { email: 'hermes-customer-test@cafeboost.test', password: 'TestPass123!' },
  owner: { email: 'cafeboost.owner@gmail.com', password: 'TestPass123!' },
};

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // Sign in once per role per theme (reuse session via context)
  async function signIn(ctx, role) {
    const page = await ctx.newPage();
    const url = role === 'owner' ? H('/for-cafes/auth') : H('/auth');
    await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(1000);
    // Defensive: switch to signin mode if not already
    const signinLink = page.locator('button:has-text("Sign in"), button:has-text("Already have an account")').first();
    if (await signinLink.count() > 0 && await signinLink.isVisible().catch(() => false)) {
      try { await signinLink.click({ timeout: 1000 }); await page.waitForTimeout(500); } catch {}
    }
    await page.locator('input#email').fill(CREDS[role].email);
    await page.locator('input#password').fill(CREDS[role].password);
    await page.locator('button[type="submit"]:has-text("Sign in")').first().click();
    await page.waitForTimeout(3000);
    const finalUrl = page.url();
    const success = !finalUrl.includes('/auth') && !finalUrl.includes('/for-cafes/auth');
    await page.close();
    return success;
  }

  const auditData = {};

  for (const mode of ['dark', 'light']) {
    console.log(`\n========== MODE: ${mode.toUpperCase()} ==========`);
    auditData[mode] = {};

    // Pre-create contexts with sessions for each role
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const customerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });

    console.log('  Signing in customer...');
    const customerOk = await signIn(customerCtx, 'customer');
    console.log('  Signing in owner...');
    const ownerOk = await signIn(ownerCtx, 'owner');
    console.log(`  customer signed in: ${customerOk}, owner signed in: ${ownerOk}`);

    for (const route of ROUTES) {
      const ctx = route.role === 'customer' ? customerCtx : route.role === 'owner' ? ownerCtx : guestCtx;
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      try {
        await page.goto(H(route.url), { waitUntil: 'networkidle', timeout: 15000 });
        await page.waitForTimeout(1500);
        const state = await page.evaluate(() => ({
          url: window.location.href,
          h1: document.querySelector('h1')?.textContent?.substring(0, 60),
          h1Count: document.querySelectorAll('h1').length,
          hasDarkClass: document.documentElement.classList.contains('dark'),
          bodyTextStart: document.body.innerText.substring(0, 150),
        }));
        await page.screenshot({ path: `/tmp/audit/v3-${mode}-${route.name}.png`, fullPage: false });
        auditData[mode][route.name] = { ...state, errors };
        const tag = state.h1Count > 0 && (route.role === 'guest' || (route.role !== 'guest')) ? '✓' : '✗';
        console.log(`  ${tag} ${route.name.padEnd(22)} → dark=${state.hasDarkClass}  h1="${state.h1?.padEnd(40)}"  errs=${errors.length}`);
      } catch (e) {
        console.log(`  ✗ ${route.name.padEnd(22)} → FAILED: ${e.message.substring(0, 60)}`);
        auditData[mode][route.name] = { error: e.message };
      }
      await page.close();
    }

    await guestCtx.close();
    await customerCtx.close();
    await ownerCtx.close();
  }

  fs.writeFileSync('/tmp/audit/v3-audit.json', JSON.stringify(auditData, null, 2));
  await browser.close();
  console.log('\n✓ Audit complete. Screenshots in /tmp/audit/v3-*.png');
})();
