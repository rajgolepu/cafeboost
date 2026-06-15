// Test signin directly and check what user it resolves to
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('[err]', e.message.substring(0, 200)));
  page.on('response', async r => {
    if (r.url().includes('token') || r.url().includes('user')) {
      try {
        const body = await r.text();
        console.log(`[${r.status()}]`, r.url().substring(0, 80));
        if (r.url().includes('token') && r.status() === 200) {
          const json = JSON.parse(body);
          console.log('  user.email:', json.user?.email);
          console.log('  user.id:', json.user?.id);
          console.log('  user.created_at:', json.user?.created_at);
        }
      } catch {}
    }
  });

  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill('hermes-customer-1781388106688@gmail.com');
  await page.locator('input#password').fill('TestPass123!');
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(4000);
  console.log('Final URL:', page.url());
  await browser.close();
})();
