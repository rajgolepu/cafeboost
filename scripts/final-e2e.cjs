// COMPLETE order flow E2E
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('[err]', e.message.substring(0, 100)));
  page.on('console', m => {
    if (m.type() === 'error') console.log('[console error]', m.text().substring(0, 200));
  });

  // Sign in
  console.log('1. Sign in customer');
  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CUST);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(4000);
  console.log('   URL:', page.url());

  // Visit cafe
  console.log('2. Visit first cafe');
  await page.goto(H('/discover'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.locator('button:has-text("Visit")').first().click();
  await page.waitForTimeout(3000);
  console.log('   URL:', page.url());

  // Go to menu
  console.log('3. Add 2 items to cart');
  await page.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const adds = page.locator('button:has-text("Add"):not([disabled])');
  const addCount = await adds.count();
  console.log('   Add buttons:', addCount);
  await adds.nth(0).click();
  await page.waitForTimeout(400);
  await adds.nth(1).click();
  await page.waitForTimeout(1500);

  // Open cart by clicking the bottom pill
  console.log('4. Open cart sheet');
  const viewCartBtn = page.locator('button:has-text("View cart"), button:has(svg.lucide-shopping-bag)').filter({ hasText: /Open|View cart/i }).first();
  if (await viewCartBtn.count() > 0) {
    await viewCartBtn.click();
    await page.waitForTimeout(1000);
    console.log('   Cart opened');
  } else {
    // Try finding by ShoppingBag icon
    const bagBtn = page.locator('button:has(.lucide-shopping-bag)').first();
    if (await bagBtn.count() > 0) {
      await bagBtn.click();
      await page.waitForTimeout(1000);
    }
  }
  await page.screenshot({ path: '/tmp/audit/e2e-final-1-cart-open.png' });

  // Click Pay button in expanded cart
  console.log('5. Click Pay button');
  const payBtn = page.locator('button').filter({ hasText: /^Pay\s/ }).first();
  if (await payBtn.count() > 0) {
    await payBtn.click();
    await page.waitForTimeout(3000);
    console.log('   Pay clicked, looking for dialog...');
    await page.screenshot({ path: '/tmp/audit/e2e-final-2-pay-clicked.png' });

    // Look for PaymentDialog
    const dialog = page.locator('[role="dialog"]');
    if (await dialog.count() > 0) {
      console.log('   Dialog open');
      const dialogText = await dialog.textContent();
      console.log('   Dialog content:', dialogText.substring(0, 300));
      // Look for Cash radio/button
      const cashOption = dialog.locator('label, button').filter({ hasText: /Cash/i }).first();
      if (await cashOption.count() > 0) {
        await cashOption.click();
        await page.waitForTimeout(800);
        console.log('   Selected Cash');
      }
      // Look for confirm/place order button
      const confirmBtn = dialog.locator('button').filter({ hasText: /Place order|Confirm|Pay/ }).first();
      if (await confirmBtn.count() > 0) {
        await confirmBtn.click();
        await page.waitForTimeout(4000);
        console.log('   Confirmed');
      }
      await page.screenshot({ path: '/tmp/audit/e2e-final-3-confirmed.png' });
    } else {
      console.log('   No dialog found');
    }
  } else {
    console.log('   Pay button not found');
  }

  // Check /app/orders
  console.log('\n6. Verify order in /app/orders');
  await page.goto(H('/app/orders'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const ordersText = await page.locator('body').textContent();
  console.log('   Has Cappuccino:', ordersText.includes('Cappuccino'));
  console.log('   Has Cortado:', ordersText.includes('Cortado'));
  console.log('   Has Pay at counter:', ordersText.includes('Pay at counter'));
  console.log('   Has "PLACED":', /placed|PLACED/i.test(ordersText));
  await page.screenshot({ path: '/tmp/audit/e2e-final-4-orders.png' });

  await browser.close();
  console.log('\n=== FINAL E2E DONE ===');
})();
