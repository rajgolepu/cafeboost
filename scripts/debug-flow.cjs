// Clean step-by-step debug
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

async function dumpState(page, label) {
  const s = await page.evaluate(() => {
    const out = { url: window.location.href, ls: {}, dark: document.documentElement.classList.contains('dark') };
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out.ls[k] = (localStorage.getItem(k) || '').substring(0, 250);
    }
    return out;
  });
  console.log(`[${label}] url=${s.url}`);
  Object.entries(s.ls).forEach(([k, v]) => console.log(`    ls.${k} = ${v}`));
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  // 1. Sign in
  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CUST);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(3500);
  await dumpState(page, 'after signin');

  // 2. Discover
  await page.goto(H('/discover'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await dumpState(page, 'on /discover');

  // Find all Visit buttons and their text
  const visitData = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    return buttons.filter(b => b.textContent?.includes('Visit')).map(b => ({
      text: b.textContent?.trim(),
      visible: b.offsetParent !== null,
      parentText: b.closest('[class*="Card"], div[role]')?.textContent?.substring(0, 100),
    }));
  });
  console.log('Visit buttons found:', visitData.length);
  visitData.forEach((v, i) => console.log(`  [${i}]`, v));

  // 3. Click first Visit, wait for nav
  const firstVisit = page.locator('button:has-text("Visit")').first();
  console.log('\nClicking first Visit...');
  await firstVisit.click();
  await page.waitForTimeout(2500);
  await dumpState(page, 'after Visit click');

  // 4. Go to menu
  await page.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await dumpState(page, 'on /app/menu');

  // 5. Check what's visible
  const menuText = await page.locator('body').textContent();
  const hasCappuccino = menuText.includes('Cappuccino');
  const hasColdBrew = menuText.includes('Cold Brew');
  const hasPickACafe = menuText.includes('Pick a cafe') || menuText.includes('Find your cafe');
  const addButtons = await page.locator('button:has-text("Add")').count();
  console.log(`menu text: hasCappuccino=${hasCappuccino} hasColdBrew=${hasColdBrew} hasPickACafe=${hasPickACafe} addButtons=${addButtons}`);

  // 6. If we have Add buttons, click first
  if (addButtons > 0) {
    await page.locator('button:has-text("Add")').first().click();
    await page.waitForTimeout(1500);
    await dumpState(page, 'after Add click');
  }
  await page.screenshot({ path: '/tmp/audit/debug-flow-1.png' });

  await browser.close();
})();
