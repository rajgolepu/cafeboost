// Debug: actual signin flow
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const APP_HASH = (path) => `${APP}/#${path.startsWith('/') ? path : '/' + path}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  const page = await ctx.newPage();

  page.on('console', m => console.log(`[${m.type()}]`, m.text()));
  page.on('pageerror', e => console.log('[ERROR]', e.message));
  page.on('response', r => {
    if (r.status() >= 400) console.log(`[HTTP ${r.status()}]`, r.url());
  });

  console.log('1. Go to /auth');
  await page.goto(APP_HASH('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  console.log('After goto, URL:', page.url());

  // Inspect what's on the page
  const inspection = await page.evaluate(() => {
    return {
      url: window.location.href,
      mode: document.title,
      inputs: Array.from(document.querySelectorAll('input')).map(i => ({ id: i.id, type: i.type, name: i.name, placeholder: i.placeholder, visible: i.offsetParent !== null })),
      buttons: Array.from(document.querySelectorAll('button')).map(b => ({ text: b.textContent?.trim().substring(0, 40), type: b.type, visible: b.offsetParent !== null, disabled: b.disabled })),
      h1: document.querySelector('h1')?.textContent,
      h2: Array.from(document.querySelectorAll('h2')).map(h => h.textContent),
    };
  });
  console.log('Page state:', JSON.stringify(inspection, null, 2));

  console.log('\n2. Fill credentials');
  await page.locator('input#email').fill('hermes-customer-test@cafeboost.test');
  await page.locator('input#password').fill('TestPass123!');
  await page.waitForTimeout(200);

  console.log('\n3. Click submit');
  await page.locator('button[type="submit"]').first().click();
  console.log('Waiting for navigation or toast...');
  await page.waitForTimeout(4000);

  const after = await page.evaluate(() => {
    const storage = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      storage[k] = localStorage.getItem(k)?.substring(0, 100);
    }
    return {
      url: window.location.href,
      title: document.title,
      localStorage: storage,
      sbAuthKeys: Object.keys(storage).filter(k => k.includes('sb-') || k.includes('supabase') || k.includes('auth')),
      h1: document.querySelector('h1')?.textContent,
      bodyTextStart: document.body.innerText.substring(0, 200),
    };
  });
  console.log('\n4. After signin:', JSON.stringify(after, null, 2));

  await page.screenshot({ path: '/tmp/audit/v2-debug-after-signin.png' });

  await browser.close();
})();
