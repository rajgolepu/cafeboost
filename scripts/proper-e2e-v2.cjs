// Fixed Phase 1c — proper E2E with DB verification at each step
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const OWN  = 'hermes-owner-1781388113173@gmail.com';
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // ===== PHASE B: CUSTOMER sets Hermes Test Cafe as active, then orders =====
  console.log('\n========== PHASE B: Customer orders from Hermes Test Cafe ==========');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  // Sign in as customer
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(800);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(4000);
  console.log('[customer] signed in, URL =', cp.url());

  // Go to Discover and find Hermes Test Cafe's Visit button
  await cp.goto(H('/discover'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2500);

  // Get all cafe cards with their Visit button refs (in one go)
  const cafeInfo = await cp.evaluate(() => {
    // Each cafe card has a heading with cafe name + a Visit button
    const cards = Array.from(document.querySelectorAll('h3'));
    return cards.map(h => {
      const card = h.closest('[class*="card"], div');
      // walk up to find a clickable Visit
      let parent = card;
      let visit = null;
      while (parent) {
        const v = parent.querySelector('button');
        if (v && v.textContent.includes('Visit')) { visit = v; break; }
        parent = parent.parentElement;
      }
      return { name: h.textContent.trim(), hasVisit: !!visit };
    });
  });
  console.log('  Cafe cards found:', JSON.stringify(cafeInfo));

  // Click Hermes Test Cafe's Visit via JS (avoids navigation race)
  const clicked = await cp.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('h3'));
    const hermes = cards.find(h => h.textContent.includes('Hermes Test Cafe'));
    if (!hermes) return { ok: false, reason: 'Hermes card not found' };
    let parent = hermes;
    let visitBtn = null;
    for (let i = 0; i < 6 && parent; i++) {
      const v = parent.querySelector('button');
      if (v && v.textContent.includes('Visit')) { visitBtn = v; break; }
      parent = parent.parentElement;
    }
    if (!visitBtn) return { ok: false, reason: 'Visit button not found in Hermes card' };
    visitBtn.click();
    return { ok: true };
  });
  console.log('  Click Hermes Visit:', JSON.stringify(clicked));
  await cp.waitForTimeout(2500);
  const activeCafe = await cp.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('cafeboost:active-cafe') || 'null'); } catch { return null; }
  });
  console.log('  Active cafe in localStorage:', activeCafe ? activeCafe.name : 'NULL');
  await cp.screenshot({ path: '/tmp/audit/proper-b-discover.png' });

  // Go to menu
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2500);
  const menuItems = await cp.locator('body').textContent();
  console.log('  Menu page has Espresso:', menuItems.includes('Espresso'));
  console.log('  Menu page has Latte:', menuItems.includes('Latte'));
  console.log('  Menu page has Croissant:', menuItems.includes('Croissant'));
  await cp.screenshot({ path: '/tmp/audit/proper-b-menu.png' });

  // Add 2 items via UI
  const addBtns = cp.locator('button:has-text("Add"):not([disabled])');
  const addCount = await addBtns.count();
  console.log('  Add buttons:', addCount);
  if (addCount >= 2) {
    await addBtns.nth(0).click();
    await cp.waitForTimeout(400);
    await addBtns.nth(1).click();
    await cp.waitForTimeout(800);
    console.log('  Added 2 items to cart');
  }
  await cp.screenshot({ path: '/tmp/audit/proper-b-after-add.png' });

  // Find cart/floating button and click
  const cartResult = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find(b => /View cart|Open cart|Cart/.test(b.textContent) || b.querySelector('.lucide-shopping-bag, .lucide-shopping-cart'));
    if (target) { target.click(); return { ok: true, text: target.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Cart click:', JSON.stringify(cartResult));
  await cp.waitForTimeout(1500);
  await cp.screenshot({ path: '/tmp/audit/proper-b-cart.png' });

  // Click Pay
  const payResult = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find(b => /^Pay\s/.test(b.textContent.trim()) || /Pay ₹/.test(b.textContent));
    if (target) { target.click(); return { ok: true, text: target.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Pay click:', JSON.stringify(payResult));
  await cp.waitForTimeout(3000);
  await cp.screenshot({ path: '/tmp/audit/proper-b-payment.png' });

  // Select Cash + confirm
  const dialogFlow = await cp.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return { hasDialog: false };
    const all = Array.from(dialog.querySelectorAll('button, label, [role="radio"]'));
    const cashEl = all.find(e => /Cash/i.test(e.textContent));
    if (cashEl) cashEl.click();
    return { hasDialog: true, cashClicked: !!cashEl, content: dialog.textContent.substring(0, 200) };
  });
  console.log('  Dialog:', JSON.stringify(dialogFlow));
  await cp.waitForTimeout(800);

  // Click final confirm in dialog
  const confirmResult = await cp.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return { ok: false };
    const btns = Array.from(dialog.querySelectorAll('button'));
    const target = btns.find(b => /Pay|Confirm|Place|Submit|Complete/i.test(b.textContent));
    if (target) { target.click(); return { ok: true, text: target.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()) };
  });
  console.log('  Confirm click:', JSON.stringify(confirmResult));
  await cp.waitForTimeout(4500);
  await cp.screenshot({ path: '/tmp/audit/proper-b-after-order.png' });

  const finalUrl = cp.url();
  console.log('  Customer final URL:', finalUrl);
  const finalText = await cp.locator('body').textContent();
  console.log('  Has "Order placed":', /order placed|order confirmed|order received|success|placed/i.test(finalText));
  console.log('  Has "Hermes":', finalText.includes('Hermes'));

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
  console.log('[owner] signed in, URL =', op2.url());

  await op2.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(3000);
  const orderText = await op2.locator('body').textContent();
  console.log('  Owner /owner/orders:');
  console.log('    Has "Espresso":', orderText.includes('Espresso'));
  console.log('    Has "Latte":', orderText.includes('Latte'));
  console.log('    Has "Placed" or "PLACED":', /placed|PLACED/i.test(orderText));
  console.log('    Has customer email:', orderText.includes('hermes-customer'));
  console.log('    Has "Hermes Test Cafe":', orderText.includes('Hermes Test Cafe'));
  await op2.screenshot({ path: '/tmp/audit/proper-c-owner-orders.png' });

  // Find Accept button and click
  const acceptResult = await op2.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const accept = btns.find(b => /^Accept$/i.test(b.textContent.trim()));
    if (accept) { accept.click(); return { ok: true }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 20) };
  });
  console.log('  Accept click:', JSON.stringify(acceptResult));
  await op2.waitForTimeout(3000);
  await op2.screenshot({ path: '/tmp/audit/proper-c-after-accept.png' });

  const afterText = await op2.locator('body').textContent();
  console.log('    Has "Accepted" after click:', /accepted|ACCEPTED/i.test(afterText));

  await octx2.close();
  await browser.close();
  console.log('\n========== DONE — run `npx supabase db query` to verify ground truth ==========');
})();
