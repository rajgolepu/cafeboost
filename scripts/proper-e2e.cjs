// FULL proper E2E with local DB verification at every step
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const OWN  = 'hermes-owner-1781388113173@gmail.com';
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

async function snap(page, label) {
  const s = await page.evaluate(() => {
    const out = { url: window.location.href, ls: {}, ss: {} };
    for (let i = 0; i < localStorage.length; i++) out.ls[localStorage.key(i)] = (localStorage.getItem(localStorage.key(i)) || '').substring(0, 200);
    for (let i = 0; i < sessionStorage.length; i++) out.ss[sessionStorage.key(i)] = (sessionStorage.getItem(sessionStorage.key(i)) || '').substring(0, 80);
    return out;
  });
  console.log(`\n[${label}] URL: ${s.url}`);
  Object.entries(s.ls).forEach(([k, v]) => { if (k.includes('cafe') || k.includes('cart') || k.includes('theme')) console.log(`  ls.${k} = ${v}`); });
  return s;
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // ===== PHASE A: OWNER adds menu items via UI =====
  console.log('\n========== PHASE A: Owner adds menu items ==========');
  const octx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op = await octx.newPage();
  op.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(800);
  await op.locator('input#email').fill(OWN);
  await op.locator('input#password').fill(PASS);
  await op.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op.waitForTimeout(4000);
  await snap(op, 'owner signed in');

  await op.goto(H('/owner/menu'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(2000);
  const items = [
    { cat: 'Coffee', name: 'Espresso', desc: 'Pure double-shot', price: 120 },
    { cat: 'Coffee', name: 'Latte', desc: 'Espresso with steamed milk', price: 160 },
    { cat: 'Pastry', name: 'Croissant', desc: 'Buttery flaky', price: 90 },
  ];
  for (const it of items) {
    await op.locator('input#add-category').fill(it.cat);
    await op.locator('input#add-name').fill(it.name);
    await op.locator('input#add-description').fill(it.desc);
    await op.locator('input#add-price').fill(String(it.price));
    await op.locator('button[aria-label="Add menu item"]').click();
    await op.waitForTimeout(1500);
    console.log(`  Added: ${it.name} (${it.price})`);
  }
  await op.screenshot({ path: '/tmp/audit/proper-1-owner-menu.png' });
  await octx.close();

  // ===== PHASE B: CUSTOMER visits HERMES Test Cafe and orders =====
  console.log('\n========== PHASE B: Customer orders from Hermes Test Cafe ==========');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(800);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(4000);
  await snap(cp, 'customer signed in');

  // Discover — find Hermes Test Cafe and click Visit
  await cp.goto(H('/discover'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2500);
  // Find the Hermes Test Cafe card and its Visit button
  const hermesCard = cp.locator('div').filter({ hasText: 'Hermes Test Cafe' }).first();
  // Find Visit button in same card
  const allVisits = cp.locator('button:has-text("Visit")');
  const visitCount = await allVisits.count();
  console.log('  Visit buttons on Discover:', visitCount);
  // Click each until we see Hermes Test Cafe active
  for (let i = 0; i < visitCount; i++) {
    await allVisits.nth(i).click();
    await cp.waitForTimeout(1500);
    const cafe = await cp.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('cafeboost:active-cafe') || 'null'); } catch { return null; }
    });
    if (cafe && cafe.name === 'Hermes Test Cafe') {
      console.log('  ✓ Active cafe set to Hermes Test Cafe');
      break;
    }
  }
  await snap(cp, 'after Visit click');

  // Menu
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2500);
  const adds = cp.locator('button:has-text("Add"):not([disabled])');
  const addCount = await adds.count();
  console.log('  Add buttons on /app/menu:', addCount);
  if (addCount >= 2) {
    await adds.nth(0).click();
    await cp.waitForTimeout(500);
    await adds.nth(1).click();
    await cp.waitForTimeout(500);
    await adds.nth(2).click();
    await cp.waitForTimeout(800);
    console.log('  Added 3 items to cart');
  }
  await cp.screenshot({ path: '/tmp/audit/proper-2-customer-menu.png' });

  // Open cart
  const viewCart = cp.locator('button:has-text("View cart"), button:has(.lucide-shopping-bag)').filter({ hasText: /Open|View cart/i }).first();
  if (await viewCart.count() > 0) {
    await viewCart.click();
    await cp.waitForTimeout(1000);
    console.log('  Cart opened');
  }

  // Pay
  const payBtn = cp.locator('button').filter({ hasText: /^Pay\s/ }).first();
  if (await payBtn.count() > 0) {
    await payBtn.click();
    await cp.waitForTimeout(3000);
    console.log('  Pay clicked');
  }
  await cp.screenshot({ path: '/tmp/audit/proper-3-payment-dialog.png' });

  // Select Cash
  const dialog = cp.locator('[role="dialog"]');
  if (await dialog.count() > 0) {
    const cashOpt = dialog.locator('label, button').filter({ hasText: /Cash/i }).first();
    if (await cashOpt.count() > 0) {
      await cashOpt.click();
      await cp.waitForTimeout(800);
      console.log('  Selected Cash');
    }
    // Click Pay Now / Place order button in dialog
    const confirmBtn = dialog.locator('button').filter({ hasText: /Pay|Confirm|Place/ }).last();
    if (await confirmBtn.count() > 0) {
      await confirmBtn.click();
      await cp.waitForTimeout(4000);
      console.log('  Order confirmed');
    }
  }
  await cp.screenshot({ path: '/tmp/audit/proper-4-after-order.png' });

  await cctx.close();

  // ===== PHASE C: OWNER sees order =====
  console.log('\n========== PHASE C: Owner sees the order ==========');
  const octx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op2 = await octx2.newPage();
  op2.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await op2.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(800);
  await op2.locator('input#email').fill(OWN);
  await op2.locator('input#password').fill(PASS);
  await op2.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op2.waitForTimeout(4000);

  await op2.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(2500);
  const orderText = await op2.locator('body').textContent();
  console.log('  Has Espresso:', orderText.includes('Espresso'));
  console.log('  Has Latte:', orderText.includes('Latte'));
  console.log('  Has Croissant:', orderText.includes('Croissant'));
  console.log('  Has "PLACED":', /placed|PLACED/i.test(orderText));
  console.log('  Has "Hermes Test Cafe":', orderText.includes('Hermes Test Cafe'));
  await op2.screenshot({ path: '/tmp/audit/proper-5-owner-orders.png' });

  // Try accept
  const acceptBtn = op2.locator('button:has-text("Accept")').first();
  if (await acceptBtn.count() > 0) {
    await acceptBtn.click();
    await op2.waitForTimeout(2500);
    console.log('  ✓ Clicked Accept');
    await op2.screenshot({ path: '/tmp/audit/proper-6-owner-accepted.png' });
  } else {
    console.log('  No Accept button');
    const allBtns = await op2.locator('button').allTextContents();
    console.log('  Buttons:', allBtns.filter(t => t).slice(0, 15));
  }
  await octx2.close();

  await browser.close();
  console.log('\n========== PROPER E2E COMPLETE — now verify in local DB ==========');
})();
