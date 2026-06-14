// FINAL E2E — full customer → owner flow with DB verification
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const OWN  = 'hermes-owner-1781388113173@gmail.com';
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';
const HERMES_ID = '16daab63-6c57-46ec-8c80-0f0caa328fb5';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // ===== PHASE B: CUSTOMER =====
  console.log('\n========== PHASE B: Customer orders from Hermes Test Cafe ==========');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 200)));
  cp.on('console', m => { if (m.type() === 'error') console.log('  [c.err]', m.text().substring(0, 150)); });

  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1500);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);
  console.log('[1] signed in');

  // Set active cafe + reload menu
  await cp.evaluate((cafeId) => {
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify({
      id: cafeId, slug: 'hermes-cafe-1781388115768', name: 'Hermes Test Cafe', currency: 'INR',
    }));
  }, HERMES_ID);
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(2000);
  await cp.reload({ waitUntil: 'networkidle' });
  await cp.waitForTimeout(4000);

  const menuText = await cp.locator('body').textContent();
  console.log('[2] Menu has Espresso:', menuText.includes('Espresso'));
  console.log('    Menu has Latte:', menuText.includes('Latte'));
  console.log('    Menu has Croissant:', menuText.includes('Croissant'));
  await cp.screenshot({ path: '/tmp/audit/f1-menu.png', fullPage: true });

  // Add 2 items
  const addBtns = cp.locator('button').filter({ hasText: /^Add$/ });
  const addCount = await addBtns.count();
  console.log('[3] Add buttons:', addCount);
  for (let i = 0; i < Math.min(2, addCount); i++) {
    await addBtns.nth(i).click();
    await cp.waitForTimeout(300);
  }
  await cp.screenshot({ path: '/tmp/audit/f2-after-add.png' });

  // Open cart
  const cart1 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /View cart|Open cart|Cart|^\d+\s*items?/i.test(b.textContent));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 20) };
  });
  console.log('[4] Cart click:', JSON.stringify(cart1));
  await cp.waitForTimeout(2000);

  // Click Pay / Place Order
  const cart2 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Pay |^Proceed|Place order|Confirm order|Place your order|Checkout/i.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 20) };
  });
  console.log('[5] Pay click:', JSON.stringify(cart2));
  await cp.waitForTimeout(3000);
  await cp.screenshot({ path: '/tmp/audit/f3-payment.png' });

  // Select Cash in dialog
  const dlg = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { hasDialog: false };
    const els = Array.from(d.querySelectorAll('button, label, [role="radio"], div[class*="cursor-pointer"]'));
    const cash = els.find(e => /Cash/i.test(e.textContent));
    if (cash) cash.click();
    return { hasDialog: true, cashClicked: !!cash, html: d.innerHTML.substring(0, 300) };
  });
  console.log('[6] Dialog:', JSON.stringify({ hasDialog: dlg.hasDialog, cashClicked: dlg.cashClicked }));
  await cp.waitForTimeout(1500);

  // Confirm in dialog
  const conf = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { ok: false };
    const btns = Array.from(d.querySelectorAll('button'));
    const t = btns.find(b => /Pay|Confirm|Place|Complete|Submit|Place your order/i.test(b.textContent) && !b.disabled);
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => `${b.textContent.trim()}:dis=${b.disabled}`) };
  });
  console.log('[7] Confirm:', JSON.stringify(conf));
  await cp.waitForTimeout(6000);
  await cp.screenshot({ path: '/tmp/audit/f4-after.png' });

  const final = await cp.locator('body').textContent();
  console.log('[8] Final URL:', cp.url());
  console.log('    Has "Order placed":', /order placed|placed successfully|placed!|confirmed|thank you/i.test(final));
  console.log('    Has "Hermes":', final.includes('Hermes'));
  await cctx.close();

  // ===== PHASE C: OWNER =====
  console.log('\n========== PHASE C: Owner sees the order ==========');
  const octx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op = await octx.newPage();
  op.on('pageerror', e => console.log('  [err]', e.message.substring(0, 200)));
  op.on('console', m => { if (m.type() === 'error') console.log('  [c.err]', m.text().substring(0, 150)); });

  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(1500);
  await op.locator('input#email').fill(OWN);
  await op.locator('input#password').fill(PASS);
  await op.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op.waitForTimeout(5000);
  console.log('[owner] signed in, URL =', op.url());

  await op.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(4500);
  const orderText = await op.locator('body').textContent();
  console.log('[owner/orders]:');
  console.log('    Has "Espresso" or "Latte":', /Espresso|Latte/.test(orderText));
  console.log('    Has "placed":', /placed/i.test(orderText));
  console.log('    Has "Hermes Test Cafe":', orderText.includes('Hermes Test Cafe'));
  console.log('    Has customer email:', orderText.includes('hermes-customer'));
  await op.screenshot({ path: '/tmp/audit/f5-owner-orders.png', fullPage: true });

  // Find Accept button - may need to click order row first to expand
  const accept = await op.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Accept\s*order|Accept|Accept this/i.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('[Accept]:', JSON.stringify(accept));
  await op.waitForTimeout(3000);
  await op.screenshot({ path: '/tmp/audit/f6-after-accept.png' });

  const afterOwner = await op.locator('body').textContent();
  console.log('    After has "accepted":', /accepted|ACCEPTED/i.test(afterOwner));

  await octx.close();
  await browser.close();
  console.log('\n========== DONE — run `npx supabase db query` to verify ==========');
})();
