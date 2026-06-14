// Debug the order flow step by step
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

const CUST = 'hermes-customer-1781388106688@gmail.com';
const OWN  = 'hermes-owner-1781388113173@gmail.com';
const PASS = 'TestPass123!';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('[err]', e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text().substring(0, 200)); });

  console.log('1. Sign in customer');
  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill(CUST);
  await page.locator('input#password').fill(PASS);
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await page.waitForTimeout(3500);
  console.log('   URL:', page.url());

  console.log('2. Go to discover, click Visit on Hermes Test Cafe');
  await page.goto(H('/discover'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  // Find the Hermes Test Cafe card
  const hermesVisit = page.locator('text=Hermes Test Cafe').first();
  if (await hermesVisit.count() > 0) {
    // Find the closest Visit button
    const card = page.locator('div').filter({ hasText: 'Hermes Test Cafe' }).first();
    const visitBtn = card.locator('xpath=ancestor::div[1]').locator('button:has-text("Visit")').first();
    // Try simpler: find the parent card and click Visit
    const allVisits = page.locator('button:has-text("Visit")');
    console.log('   Total Visit buttons:', await allVisits.count());
    // Click each Visit until URL changes to /app
    for (let i = 0; i < await allVisits.count(); i++) {
      const before = page.url();
      await allVisits.nth(i).click();
      await page.waitForTimeout(800);
      const after = page.url();
      if (after !== before) {
        console.log(`   Visit #${i} worked, URL:`, after);
        break;
      }
    }
  }
  await page.waitForTimeout(2000);

  console.log('3. Go to /app/menu');
  await page.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  // Check active cafe
  const activeCafe = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter(k => k.includes('activeCafe') || k.includes('cafe'));
    const out = {};
    keys.forEach(k => out[k] = (localStorage.getItem(k) || '').substring(0, 200));
    return out;
  });
  console.log('   localStorage cafe keys:', JSON.stringify(activeCafe, null, 2).substring(0, 400));

  const addButtons = page.locator('button:has-text("Add")');
  const addCount = await addButtons.count();
  console.log('   Add buttons:', addCount);
  if (addCount > 0) {
    await addButtons.first().click();
    await page.waitForTimeout(1000);
    console.log('   Clicked first Add');

    // Check cart
    const cart = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => k.includes('cart'));
      const out = {};
      keys.forEach(k => out[k] = (localStorage.getItem(k) || '').substring(0, 300));
      return out;
    });
    console.log('   Cart localStorage:', JSON.stringify(cart, null, 2).substring(0, 400));
  }

  await page.screenshot({ path: '/tmp/audit/debug-01-after-add.png' });

  console.log('4. Open cart (click floating cart)');
  const floatingCart = page.locator('[aria-label*="cart" i], button:has(svg.lucide-shopping-bag), button:has(svg.lucide-shopping-cart)').first();
  if (await floatingCart.count() > 0) {
    await floatingCart.click();
    await page.waitForTimeout(1000);
    console.log('   Opened cart');
  } else {
    console.log('   No cart button found, looking for any visible Pay button');
    const payBtn = page.locator('button:has-text("Pay")').first();
    if (await payBtn.count() > 0) {
      await payBtn.click();
      await page.waitForTimeout(1000);
    }
  }
  await page.screenshot({ path: '/tmp/audit/debug-02-cart-open.png' });

  // Look for the actual Pay button
  const allPayButtons = await page.locator('button').allTextContents();
  const payRelated = allPayButtons.filter(t => t.match(/Pay|Checkout|Place/i));
  console.log('   Buttons related to Pay/Checkout:', payRelated);

  // Click the actual pay button (the one in FloatingCart)
  const actualPay = page.locator('button:has-text("Pay ₹"), button:has-text("Pay $")').first();
  if (await actualPay.count() > 0) {
    console.log('   Found Pay button, clicking');
    await actualPay.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: '/tmp/audit/debug-03-after-pay.png' });
    // Check for PaymentDialog
    const dialogText = await page.locator('body').textContent();
    console.log('   Has "Cash"?', dialogText.includes('Cash'));
    console.log('   Has "UPI"?', dialogText.includes('UPI'));
    console.log('   Has "Pay at counter"?', dialogText.includes('Pay at counter'));
    console.log('   Has "Razorpay"?', dialogText.includes('Razorpay'));
  } else {
    console.log('   No Pay button with currency symbol found');
  }

  // Try selecting Cash if dialog opened
  const cashOption = page.locator('button:has-text("Cash"), button:has-text("Pay at counter"), label:has-text("Cash")').first();
  if (await cashOption.count() > 0) {
    console.log('5. Found Cash option, clicking');
    await cashOption.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: '/tmp/audit/debug-04-after-cash.png' });
  }

  // Check orders
  console.log('6. Navigate to /app/orders');
  await page.goto(H('/app/orders'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  const ordersText = await page.locator('body').textContent();
  console.log('   Has "Cappuccino":', ordersText.includes('Cappuccino'));
  console.log('   Has "No orders":', ordersText.includes('No orders'));
  console.log('   Has "₹":', ordersText.includes('₹'));
  await page.screenshot({ path: '/tmp/audit/debug-05-orders.png' });

  await browser.close();
})();
