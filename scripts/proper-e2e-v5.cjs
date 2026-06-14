// PROPER E2E v5 — direct localStorage injection with real Hermes Test Cafe id
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const OWN  = 'hermes-owner-1781388113173@gmail.com';
const CUST = 'hermes-customer-1781388106688@gmail.com';
const PASS = 'TestPass123!';

// Hermes Test Cafe (from DB ground truth)
const HERMES_ID = '16daab63-6c57-46ec-8c80-0f0caa328fb5';
const HERMES_SLUG = 'hermes-cafe-1781388115768';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // ===== PHASE B: CUSTOMER signs in, injects Hermes cafe, orders =====
  console.log('\n========== PHASE B: Customer orders from Hermes Test Cafe ==========');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);
  console.log('[customer] signed in, URL =', cp.url());

  // Fetch Hermes from cafes_safe (public view) and inject
  const injected = await cp.evaluate(async (cafeId) => {
    const SUPABASE_URL = 'http://127.0.0.1:54321';
    const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
    // cafes_safe is publicly readable
    const r = await fetch(`${SUPABASE_URL}/rest/v1/cafes_safe?id=eq.${cafeId}&select=*`, {
      headers: { apikey: ANON },
    });
    const arr = await r.json();
    if (!arr || !arr.length) return { err: 'no cafe in safe view', status: r.status };
    const c = arr[0];
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify({
      id: c.id, slug: c.slug, name: c.name, currency: c.currency || 'INR',
    }));
    return { ok: true, name: c.name, slug: c.slug };
  }, HERMES_ID);
  console.log('  Inject:', JSON.stringify(injected));

  // Go to menu
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(4000);
  const menuText = await cp.locator('body').textContent();
  console.log('  Menu has Espresso:', menuText.includes('Espresso'));
  console.log('  Menu has Latte:', menuText.includes('Latte'));
  console.log('  Menu has Croissant:', menuText.includes('Croissant'));
  console.log('  Menu has Cappuccino:', menuText.includes('Cappuccino'));
  await cp.screenshot({ path: '/tmp/audit/p4-1-menu.png' });

  const addBtns = cp.locator('button').filter({ hasText: /^Add$/ });
  const addCount = await addBtns.count();
  console.log('  Add buttons:', addCount);
  for (let i = 0; i < Math.min(2, addCount); i++) {
    await addBtns.nth(i).click();
    await cp.waitForTimeout(300);
  }
  console.log('  Clicked', Math.min(2, addCount), 'Add buttons');
  await cp.screenshot({ path: '/tmp/audit/p4-2-cart-added.png' });

  // Open cart / Pay
  const pay1 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /View cart|^Pay |Open cart|Cart|Place order|^\d+ items? in cart/.test(b.textContent));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Cart click:', JSON.stringify(pay1));
  await cp.waitForTimeout(2000);

  const pay2 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Pay |^Proceed|^Checkout|Place order|Confirm order/.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Pay click:', JSON.stringify(pay2));
  await cp.waitForTimeout(3000);
  await cp.screenshot({ path: '/tmp/audit/p4-3-pay.png' });

  // Cash + confirm
  const dialog = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { hasDialog: false };
    const all = Array.from(d.querySelectorAll('button, label, [role="radio"], [data-state]'));
    const cash = all.find(e => /Cash/i.test(e.textContent));
    if (cash) cash.click();
    return { hasDialog: true, cashClicked: !!cash };
  });
  console.log('  Dialog:', JSON.stringify(dialog));
  await cp.waitForTimeout(1500);

  const confirm = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { ok: false };
    const btns = Array.from(d.querySelectorAll('button'));
    const t = btns.find(b => /Pay|Confirm|Place|Complete|Submit/i.test(b.textContent) && !b.disabled);
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => `${b.textContent.trim()}:dis=${b.disabled}`) };
  });
  console.log('  Confirm:', JSON.stringify(confirm));
  await cp.waitForTimeout(5000);
  await cp.screenshot({ path: '/tmp/audit/p4-4-after-order.png' });

  console.log('  Final URL:', cp.url());
  const finalText = await cp.locator('body').textContent();
  console.log('  Has "Order placed":', /order placed|placed successfully|placed!|confirmed|thank you/i.test(finalText));

  await cctx.close();

  // ===== PHASE C: OWNER sees order =====
  console.log('\n========== PHASE C: Owner sees the order ==========');
  const octx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op = await octx.newPage();
  op.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(1000);
  await op.locator('input#email').fill(OWN);
  await op.locator('input#password').fill(PASS);
  await op.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op.waitForTimeout(5000);

  await op.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(4000);
  const orderText = await op.locator('body').textContent();
  console.log('  /owner/orders:');
  console.log('    Has "Espresso" or "Latte":', /Espresso|Latte/.test(orderText));
  console.log('    Has "placed":', /placed/i.test(orderText));
  console.log('    Has "Hermes Test Cafe":', orderText.includes('Hermes Test Cafe'));
  console.log('    Has "Live Board":', orderText.includes('Live Board'));
  await op.screenshot({ path: '/tmp/audit/p4-5-owner-orders.png' });

  const accept = await op.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Accept$|Accept order|Accept button|^Accept[\\s\\S]*$/i.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Accept click:', JSON.stringify(accept));
  await op.waitForTimeout(3000);
  await op.screenshot({ path: '/tmp/audit/p4-6-after-accept.png' });

  const finalOwner = await op.locator('body').textContent();
  console.log('    After accept has "accepted":', /accepted|ACCEPTED/i.test(finalOwner));

  await octx.close();
  await browser.close();
  console.log('\n========== DONE — run `npx supabase db query` to verify ground truth ==========');
})();
