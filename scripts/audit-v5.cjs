// Audit using single page per role (not new pages)
const { chromium } = require('playwright');
const fs = require('fs');

const APP = 'http://127.0.0.1:8080';
const H = (path) => `${APP}/#${path.startsWith('/') ? path : '/' + path}`;

const CREDS = {
  customer: { email: 'hermes-customer-1781388106688@gmail.com', password: 'TestPass123!' },
  owner:    { email: 'hermes-owner-1781388113173@gmail.com',    password: 'TestPass123!' },
};

const ROUTES_BY_ROLE = {
  guest:    ['/', '/discover', '/for-cafes', '/for-cafes/auth', '/auth'],
  customer: ['/app', '/app/menu', '/app/orders', '/app/bookings', '/app/favorites', '/app/rewards', '/app/profile'],
  owner:    ['/dashboard', '/owner/menu', '/owner/orders', '/owner/qr', '/owner/staff', '/owner/payments'],
};

async function signIn(page, role) {
  const url = role === 'owner' ? H('/for-cafes/auth') : H('/auth');
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CREDS[role].email);
  await page.locator('input#password').fill(CREDS[role].password);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in|Log in/i }).first().click();
  await page.waitForTimeout(3500);
  return page.url();
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const audit = {};

  for (const mode of ['dark', 'light']) {
    console.log(`\n========== MODE: ${mode.toUpperCase()} ==========`);
    audit[mode] = {};

    // GUEST page
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const guestPage = await guestCtx.newPage();
    for (const url of ROUTES_BY_ROLE.guest) {
      try {
        await guestPage.goto(H(url), { waitUntil: 'networkidle', timeout: 15000 });
        await guestPage.waitForTimeout(1200);
        const s = await guestPage.evaluate(() => ({
          url: window.location.href, h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().substring(0, 60),
          hasDark: document.documentElement.classList.contains('dark'),
        }));
        await guestPage.screenshot({ path: `/tmp/audit/v5-${mode}-guest-${url.replace(/\//g, '_')}.png` });
        const key = `guest-${url}`;
        audit[mode][key] = s;
        console.log(`  ✓ ${url.padEnd(22)} h1="${s.h1}"`);
      } catch (e) { console.log(`  ✗ ${url} → ${e.message.substring(0, 50)}`); }
    }
    await guestCtx.close();

    // CUSTOMER page
    const custCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const custPage = await custCtx.newPage();
    const custAfter = await signIn(custPage, 'customer');
    console.log(`  Customer signed in → ${custAfter}`);
    for (const url of ROUTES_BY_ROLE.customer) {
      try {
        await custPage.goto(H(url), { waitUntil: 'networkidle', timeout: 15000 });
        await custPage.waitForTimeout(1500);
        const s = await custPage.evaluate(() => ({
          url: window.location.href, h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().substring(0, 60),
          hasDark: document.documentElement.classList.contains('dark'),
          bodyStart: document.body.innerText.substring(0, 100).replace(/\s+/g, ' ').trim(),
        }));
        await custPage.screenshot({ path: `/tmp/audit/v5-${mode}-customer-${url.replace(/\//g, '_')}.png` });
        const key = `customer-${url}`;
        audit[mode][key] = s;
        console.log(`  ✓ ${url.padEnd(22)} h1="${s.h1}"`);
      } catch (e) { console.log(`  ✗ ${url} → ${e.message.substring(0, 50)}`); }
    }
    await custCtx.close();

    // OWNER page
    const ownCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const ownPage = await ownCtx.newPage();
    const ownAfter = await signIn(ownPage, 'owner');
    console.log(`  Owner signed in → ${ownAfter}`);
    for (const url of ROUTES_BY_ROLE.owner) {
      try {
        await ownPage.goto(H(url), { waitUntil: 'networkidle', timeout: 15000 });
        await ownPage.waitForTimeout(1500);
        const s = await ownPage.evaluate(() => ({
          url: window.location.href, h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().substring(0, 60),
          hasDark: document.documentElement.classList.contains('dark'),
          bodyStart: document.body.innerText.substring(0, 100).replace(/\s+/g, ' ').trim(),
        }));
        await ownPage.screenshot({ path: `/tmp/audit/v5-${mode}-owner-${url.replace(/\//g, '_')}.png` });
        const key = `owner-${url}`;
        audit[mode][key] = s;
        console.log(`  ✓ ${url.padEnd(22)} h1="${s.h1}"`);
      } catch (e) { console.log(`  ✗ ${url} → ${e.message.substring(0, 50)}`); }
    }
    await ownCtx.close();
  }

  fs.writeFileSync('/tmp/audit/v5-audit.json', JSON.stringify(audit, null, 2));
  await browser.close();
  console.log('\n✓ v5 complete');
})();
