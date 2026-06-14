// Check state after each step
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

async function full(page, label) {
  const s = await page.evaluate(() => {
    const out = { url: window.location.href, ls: {}, ss: {} };
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out.ls[k] = localStorage.getItem(k);
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      out.ss[k] = (sessionStorage.getItem(k) || '').substring(0, 100);
    }
    return out;
  });
  console.log(`\n=== ${label} ===`);
  console.log('URL:', s.url);
  console.log('localStorage keys:', Object.keys(s.ls));
  console.log('sessionStorage keys:', Object.keys(s.ss));
  Object.entries(s.ls).forEach(([k, v]) => console.log(`  ls.${k} = ${v}`));
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  [err]', e.message.substring(0, 100)));

  // Sign in
  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CUST);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(4000);
  await full(page, 'after signin');

  // Go to discover
  await page.goto(H('/discover'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await full(page, 'on /discover');

  // Click first Visit
  const visit = page.locator('button:has-text("Visit")').first();
  await visit.click();
  await page.waitForTimeout(3000);
  await full(page, 'after Visit click');

  // Take a screenshot to see what happened
  await page.screenshot({ path: '/tmp/audit/dbg-after-visit.png' });
  const visibleText = await page.locator('body').textContent();
  console.log('\nVisible text snippet:', visibleText.substring(0, 400));

  await browser.close();
})();
