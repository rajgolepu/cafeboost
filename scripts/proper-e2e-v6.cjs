// PROPER E2E v6 — set localStorage first, then load menu
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';
const HERMES_ID = '16daab63-6c57-46ec-8c80-0f0caa328fb5';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 200)));
  cp.on('console', m => { if (m.type() === 'error') console.log('  [c.err]', m.text().substring(0, 200)); });

  // Step 1: go to auth and sign in
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1500);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);
  console.log('[1] signed in, URL =', cp.url());

  // Step 2: set localStorage WHILE on a page (so the React app sees it)
  const setcafe = await cp.evaluate((cafeId) => {
    // Build minimal cafe object
    const cafe = {
      id: cafeId,
      slug: 'hermes-cafe-1781388115768',
      name: 'Hermes Test Cafe',
      currency: 'INR',
    };
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify(cafe));
    return JSON.parse(localStorage.getItem('cafeboost:active-cafe') || 'null');
  }, HERMES_ID);
  console.log('[2] Set localStorage:', setcafe);

  // Step 3: navigate to /app/menu and reload to force re-read
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2000);
  // Force a reload to ensure useValidateActiveCafe runs with our localStorage
  await cp.reload({ waitUntil: 'networkidle' });
  await cp.waitForTimeout(4500);

  // Read what's on the page
  const after = await cp.evaluate(() => {
    const ls = localStorage.getItem('cafeboost:active-cafe');
    return { ls, url: window.location.href };
  });
  console.log('[3] After reload:', after.url, 'cafe=', JSON.parse(after.ls || 'null')?.name);

  const menuText = await cp.locator('body').textContent();
  console.log('[4] Menu has Espresso:', menuText.includes('Espresso'));
  console.log('    Menu has Latte:', menuText.includes('Latte'));
  console.log('    Menu has Croissant:', menuText.includes('Croissant'));
  console.log('    Menu has "Pick a cafe":', menuText.includes('Pick a cafe'));
  console.log('    Menu has "NoCafeSelected":', menuText.includes('NoCafeSelected'));
  await cp.screenshot({ path: '/tmp/audit/p5-1-menu.png', fullPage: true });

  // Check the network: did the menu query actually fire?
  const networkLog = [];
  cp.on('response', async (resp) => {
    const u = resp.url();
    if (u.includes('menu_items') || u.includes('cafes')) {
      try {
        const body = await resp.text();
        networkLog.push({ url: u.substring(0, 120), status: resp.status(), body: body.substring(0, 200) });
      } catch {}
    }
  });

  // Re-click into the page to trigger a fresh query
  await cp.locator('a[href*="menu"], button').filter({ hasText: /Menu/i }).first().click().catch(() => {});
  await cp.waitForTimeout(3000);
  console.log('[5] Network after refresh:');
  networkLog.forEach(n => console.log(`  ${n.status} ${n.url} -> ${n.body.substring(0, 100)}`));

  await browser.close();
  console.log('\n========== DONE ==========');
})();
