// Complete the order flow
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

async function dump(page, label) {
  const s = await page.evaluate(() => {
    const out = { url: window.location.href, ls: {} };
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out.ls[k] = (localStorage.getItem(k) || '').substring(0, 200);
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

  // Customer signs in, visits, adds 2 items, places order
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));
  page.on('response', r => {
    if (r.url().includes('place_order') || r.url().includes('orders')) {
      console.log(`  [HTTP ${r.status()}]`, r.url().substring(0, 100));
    }
  });

  // Sign in
  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CUST);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(3500);

  // Visit cafe
  await page.goto(H('/discover'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.locator('button:has-text("Visit")').first().click();
  await page.waitForTimeout(2500);

  // Add 2 items
  await page.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const adds = page.locator('button:has-text("Add"):not([disabled])');
  const addCount = await adds.count();
  console.log('Add buttons available:', addCount);
  await adds.nth(0).click();
  await page.waitForTimeout(500);
  await adds.nth(1).click();
  await page.waitForTimeout(500);
  await dump(page, 'cart with 2 items');

  // Now find and click the Pay button (it's in the FloatingCart at bottom)
  console.log('\nLooking for Pay button in cart UI...');
  const payBtn = page.locator('button').filter({ hasText: /^Pay\s+[₹$€£]/ }).first();
  const payCount = await payBtn.count();
  console.log('Pay button found:', payCount);
  if (payCount === 0) {
    // Look for any button with "Pay" in text
    const allPay = await page.locator('button').filter({ hasText: /Pay/ }).allTextContents();
    console.log('Buttons with Pay text:', allPay);
  } else {
    await payBtn.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: '/tmp/audit/flow-1-pay-clicked.png' });
    await dump(page, 'after Pay click');

    // PaymentDialog should be open. Look for Cash option
    const dialog = page.locator('[role="dialog"]');
    if (await dialog.count() > 0) {
      const dialogText = await dialog.textContent();
      console.log('Dialog open. Text:', dialogText.substring(0, 300));
      // Look for Cash option
      const cashBtn = dialog.locator('button, label').filter({ hasText: /Cash|Pay at counter/i }).first();
      if (await cashBtn.count() > 0) {
        await cashBtn.click();
        await page.waitForTimeout(3000);
        await dump(page, 'after Cash click');
        await page.screenshot({ path: '/tmp/audit/flow-2-cash.png' });
        // Look for "Place order" or "Confirm"
        const placeBtn = page.locator('button:has-text("Place order"), button:has-text("Confirm")').first();
        if (await placeBtn.count() > 0) {
          await placeBtn.click();
          await page.waitForTimeout(3000);
          await dump(page, 'after Place order');
          await page.screenshot({ path: '/tmp/audit/flow-3-placed.png' });
        }
      }
    }
  }

  // Check orders
  await page.goto(H('/app/orders'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const ordersText = await page.locator('body').textContent();
  console.log('\n=== /app/orders check ===');
  console.log('  Has Cappuccino:', ordersText.includes('Cappuccino'));
  console.log('  Has Cold Brew:', ordersText.includes('Cold Brew'));
  console.log('  Has "Pay at counter":', ordersText.includes('Pay at counter'));
  console.log('  Has "PLACED":', ordersText.includes('PLACED') || ordersText.includes('placed'));
  await page.screenshot({ path: '/tmp/audit/flow-4-orders.png' });

  await browser.close();
})();
