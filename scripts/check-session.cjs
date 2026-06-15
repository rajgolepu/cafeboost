// Verify which user is actually signed in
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

  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill('hermes-customer-1781388106688@gmail.com');
  await page.locator('input#password').fill('TestPass123!');
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(4000);

  const sessionInfo = await page.evaluate(async () => {
    const storage = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      storage[k] = (localStorage.getItem(k) || '');
    }
    const session = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      session[k] = (sessionStorage.getItem(k) || '');
    }
    return { url: window.location.href, storage, session, cookies: document.cookie };
  });
  console.log('URL:', sessionInfo.url);
  console.log('Cookies:', sessionInfo.cookies);
  console.log('localStorage keys:', Object.keys(sessionInfo.storage));
  console.log('sessionStorage keys:', Object.keys(sessionInfo.session));
  Object.entries(sessionInfo.session).forEach(([k, v]) => {
    console.log(`\n  ss.${k} = ${v.substring(0, 600)}`);
  });

  await browser.close();
})();
