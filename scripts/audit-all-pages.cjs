// Full visual audit — every page in light + dark mode
const { chromium } = require('playwright');
const fs = require('fs');

const APP = process.env.APP_URL || 'http://127.0.0.1:8080';

const ROUTES = [
  { name: 'landing', url: '/', role: 'guest' },
  { name: 'customer-landing', url: '/customer', role: 'guest' },
  { name: 'discover', url: '/discover', role: 'guest' },
  { name: 'owner-auth', url: '/for-cafes/auth', role: 'guest' },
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
  { name: 'admin-dashboard', url: '/admin', role: 'admin' },
  { name: 'admin-cafes', url: '/admin/cafes', role: 'admin' },
];

const CREDS = {
  customer: { email: 'hermes-customer-test@cafeboost.test', password: 'TestPass123!' },
  owner: { email: 'hermes-owner-test@cafeboost.test', password: 'TestPass123!' },
  admin: { email: 'admin@cafeboost.test', password: 'TestPass123!' },
};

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

    for (const route of ROUTES) {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: mode,
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));

      try {
        // Sign in if needed
        if (route.role !== 'guest') {
          await page.goto(APP + '/auth', { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
          // For admin/owner use for-cafes/auth, for customer use /auth
          const signInUrl = route.role === 'owner' ? '/for-cafes/auth' : '/auth';
          await page.goto(APP + signInUrl, { waitUntil: 'networkidle', timeout: 15000 });
          await page.waitForTimeout(800);
          const emailInput = page.locator('input[type="email"]').first();
          const passwordInput = page.locator('input[type="password"]').first();
          if (await emailInput.count() > 0) {
            await emailInput.fill(CREDS[route.role].email);
            await passwordInput.fill(CREDS[route.role].password);
            const submitBtn = page.locator('button[type="submit"]').first();
            if (await submitBtn.count() > 0) {
              await submitBtn.click();
              await page.waitForTimeout(2500);
            }
          }
        }

        // Navigate to target route
        await page.goto(APP + route.url, { waitUntil: 'networkidle', timeout: 15000 });
        await page.waitForTimeout(1200);

        const state = await page.evaluate(() => {
          const html = document.documentElement;
          return {
            htmlClass: html.className,
            hasDarkClass: html.classList.contains('dark'),
            title: document.title,
            h1Count: document.querySelectorAll('h1').length,
            bodyText: document.body.innerText.substring(0, 300),
            errorMessages: Array.from(document.querySelectorAll('[role="alert"]')).map(e => e.textContent),
          };
        });

        const filename = `/tmp/audit/v2-${mode}-${route.name}.png`;
        await page.screenshot({ path: filename, fullPage: false });
        auditData[mode][route.name] = { ...state, screenshot: filename, errors };
        console.log(`  ${route.name.padEnd(22)} → dark=${state.hasDarkClass}  h1=${state.h1Count}  errs=${errors.length}`);
      } catch (e) {
        console.log(`  ${route.name.padEnd(22)} → FAILED: ${e.message.substring(0, 80)}`);
        auditData[mode][route.name] = { error: e.message };
      }
      await ctx.close();
    }
  }

  fs.writeFileSync('/tmp/audit/v2-audit.json', JSON.stringify(auditData, null, 2));
  await browser.close();
  console.log('\n✓ Audit complete. Screenshots in /tmp/audit/v2-*.png');
})();
