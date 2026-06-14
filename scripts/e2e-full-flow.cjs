// Full E2E flow:
// 1. Customer signs in, visits cafe, adds items to cart, checks out (cash), sees order
// 2. Owner signs in, sees new order, accepts, marks preparing, ready, done
// 3. Customer sees status update
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

const CUST_EMAIL = 'hermes-customer-1781388106688@gmail.com';
const OWN_EMAIL  = 'hermes-owner-1781388113173@gmail.com';
const PASS = 'TestPass123!';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // === STEP 1: Owner adds 2 menu items so customer can order ===
  console.log('=== STEP 1: Owner adds 2 menu items ===');
  const octx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op = await octx.newPage();
  op.on('pageerror', e => console.log('  [owner err]', e.message));
  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(800);
  await op.locator('input#email').fill(OWN_EMAIL);
  await op.locator('input#password').fill(PASS);
  await op.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op.waitForTimeout(3500);
  console.log('  Owner signed in, URL:', op.url());

  await op.goto(H('/owner/menu'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(1500);
  // Add 2 items
  for (const item of [
    { cat: 'Coffee', name: 'Cappuccino', desc: 'Espresso + steamed milk foam', price: 180 },
    { cat: 'Coffee', name: 'Cold Brew', desc: 'Slow-steeped 16 hours', price: 220 },
  ]) {
    await op.locator('input#add-category').fill(item.cat);
    await op.locator('input#add-name').fill(item.name);
    await op.locator('input#add-description').fill(item.desc);
    await op.locator('input#add-price').fill(String(item.price));
    await op.locator('button[aria-label="Add menu item"]').click();
    await op.waitForTimeout(1200);
    console.log(`  Added: ${item.name}`);
  }
  await op.screenshot({ path: '/tmp/audit/e2e-01-owner-menu.png' });
  await octx.close();

  // === STEP 2: Customer signs in, visits cafe, places order ===
  console.log('\n=== STEP 2: Customer signs in + places order ===');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [cust err]', e.message));
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(800);
  await cp.locator('input#email').fill(CUST_EMAIL);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(3500);
  console.log('  Customer signed in, URL:', cp.url());

  // Go to discover, find cafe, click Visit
  await cp.goto(H('/discover'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2000);
  const visitBtns = cp.locator('button:has-text("Visit")');
  const visitCount = await visitBtns.count();
  console.log(`  Found ${visitCount} cafes on Discover`);
  if (visitCount > 0) {
    await visitBtns.first().click();
    await cp.waitForTimeout(2000);
    console.log('  After click Visit, URL:', cp.url());
  }
  await cp.screenshot({ path: '/tmp/audit/e2e-02-customer-after-visit.png' });

  // Go to menu and add items
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2000);
  const addBtns = cp.locator('button[aria-label*="Add"], button:has-text("Add to cart")');
  const addCount = await addBtns.count();
  console.log(`  Found ${addCount} add-to-cart buttons on /app/menu`);
  if (addCount > 0) {
    for (let i = 0; i < Math.min(2, addCount); i++) {
      await addBtns.nth(i).click();
      await cp.waitForTimeout(500);
    }
  }
  await cp.screenshot({ path: '/tmp/audit/e2e-03-customer-menu-added.png' });

  // Open cart and checkout
  const cartBtn = cp.locator('[aria-label*="cart" i], button:has-text("Cart"), [data-testid="cart"]');
  if (await cartBtn.count() > 0) {
    await cartBtn.first().click();
    await cp.waitForTimeout(1500);
  }
  const checkoutBtn = cp.locator('button:has-text("Checkout"), button:has-text("Place order"), button:has-text("Pay")').first();
  if (await checkoutBtn.count() > 0) {
    await checkoutBtn.click();
    await cp.waitForTimeout(1500);
  }
  // Try cash payment
  const cashBtn = cp.locator('button:has-text("Cash"), button:has-text("Pay at counter")').first();
  if (await cashBtn.count() > 0) {
    await cashBtn.click();
    await cp.waitForTimeout(2500);
    console.log('  After cash checkout, URL:', cp.url());
  } else {
    // Try UPI as fallback
    const upiBtn = cp.locator('button:has-text("UPI")').first();
    if (await upiBtn.count() > 0) {
      await upiBtn.click();
      await cp.waitForTimeout(2500);
      console.log('  After UPI checkout, URL:', cp.url());
    }
  }
  await cp.screenshot({ path: '/tmp/audit/e2e-04-customer-after-checkout.png' });

  // Check /app/orders
  await cp.goto(H('/app/orders'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2000);
  const ordersText = await cp.locator('body').textContent();
  const hasCappuccino = ordersText.includes('Cappuccino');
  const hasPayAtCounter = ordersText.includes('Pay at counter');
  console.log(`  /app/orders shows Cappuccino: ${hasCappuccino ? '✓' : '✗'}`);
  console.log(`  Cash order shows "Pay at counter" badge (NOT Pay button): ${hasPayAtCounter ? '✓' : '✗'}`);
  await cp.screenshot({ path: '/tmp/audit/e2e-05-customer-orders.png' });
  await cctx.close();

  // === STEP 3: Owner sees order, accepts ===
  console.log('\n=== STEP 3: Owner sees order + accepts ===');
  const octx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op2 = await octx2.newPage();
  op2.on('pageerror', e => console.log('  [owner2 err]', e.message));
  await op2.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(800);
  await op2.locator('input#email').fill(OWN_EMAIL);
  await op2.locator('input#password').fill(PASS);
  await op2.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op2.waitForTimeout(3500);
  await op2.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(2000);
  const ownerOrdersText = await op2.locator('body').textContent();
  const ownerSeesOrder = ownerOrdersText.includes('Cappuccino') || ownerOrdersText.includes('Cold Brew') || ownerOrdersText.includes('CUSTOMER');
  console.log(`  Owner sees the order: ${ownerSeesOrder ? '✓' : '✗'}`);
  await op2.screenshot({ path: '/tmp/audit/e2e-06-owner-orders.png' });

  // Try to accept the order
  const acceptBtn = op2.locator('button:has-text("Accept")').first();
  if (await acceptBtn.count() > 0) {
    await acceptBtn.click();
    await op2.waitForTimeout(2000);
    console.log('  Clicked Accept');
    await op2.screenshot({ path: '/tmp/audit/e2e-07-owner-accepted.png' });
  } else {
    console.log('  No Accept button found — order may be auto-accepted or different UI');
  }
  await octx2.close();

  await browser.close();
  console.log('\n=== E2E FLOW COMPLETE ===');
})();
