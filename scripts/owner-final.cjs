// Owner side: verify the order is visible
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const OWN = 'hermes-owner-1781388113173@gmail.com';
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

  console.log('1. Owner signin');
  await page.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(OWN);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(4000);
  console.log('   URL:', page.url());

  // Check owner dashboard
  console.log('2. Owner dashboard');
  await page.screenshot({ path: '/tmp/audit/owner-final-1-dashboard.png' });

  // Go to orders
  console.log('3. Owner orders page');
  await page.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const ordersText = await page.locator('body').textContent();
  console.log('   Has Cappuccino:', ordersText.includes('Cappuccino'));
  console.log('   Has Cortado:', ordersText.includes('Cortado'));
  console.log('   Has "Live Board":', ordersText.includes('Live Board'));
  console.log('   Has Accept button:', ordersText.includes('Accept'));

  // Try to accept
  const acceptBtn = page.locator('button:has-text("Accept")').first();
  if (await acceptBtn.count() > 0) {
    console.log('4. Clicking Accept');
    await acceptBtn.click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: '/tmp/audit/owner-final-2-accepted.png' });
    // Check status changed
    const afterText = await page.locator('body').textContent();
    console.log('   Has "ACCEPTED":', afterText.includes('ACCEPTED'));
  } else {
    console.log('4. No Accept button found');
    // Look for "Mark" or "Start preparing" or other actions
    const allButtons = await page.locator('button').allTextContents();
    console.log('   All buttons:', allButtons.filter(t => t.length > 0).slice(0, 20));
  }

  await browser.close();
  console.log('\n=== OWNER FLOW DONE ===');
})();
