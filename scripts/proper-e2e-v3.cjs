// PROPER E2E — direct localStorage cafe injection, no Discover race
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

  // ===== PHASE B: CUSTOMER signs in, sets active cafe via localStorage, orders =====
  console.log('\n========== PHASE B: Customer orders from Hermes Test Cafe ==========');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));
  cp.on('console', m => { if (m.type() === 'error') console.log('  [console.err]', m.text().substring(0, 150)); });

  // Sign in as customer
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);
  console.log('[customer] signed in, URL =', cp.url());

  // Inject Hermes Test Cafe as active cafe via localStorage
  // First fetch real cafe data from API to make sure shape is correct
  const cafeData = await cp.evaluate(async () => {
    const r = await fetch('http://127.0.0.1:8080/api/cafes/active', { method: 'GET' }).catch(() => null);
    return r ? r.status : 'no proxy';
  });
  console.log('  /api/cafes/active status:', cafeData);

  // Direct: call supabase REST from inside the page to get the real cafe shape
  const hermes = await cp.evaluate(async () => {
    const SUPABASE_URL = 'http://127.0.0.1:54321';
    const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
    const ss = sessionStorage;
    let access = null;
    for (let i = 0; i < ss.length; i++) {
      const v = ss.getItem(ss.key(i));
      try {
        const parsed = JSON.parse(v);
        if (parsed?.access_token) { access = parsed.access_token; break; }
      } catch {}
    }
    if (!access) return { err: 'no access token in sessionStorage' };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/cafes?name=eq.Hermes Test Cafe&select=*`, {
      headers: { apikey: ANON, Authorization: `Bearer ${access}` },
    });
    const arr = await r.json();
    if (!arr || !arr.length) return { err: 'no cafe' };
    const c = arr[0];
    // Inject as active cafe
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify(c));
    return { ok: true, cafeId: c.id, name: c.name };
  });
  console.log('  Hermes cafe inject:', JSON.stringify(hermes));

  // Go to menu
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(3000);
  const menuText = await cp.locator('body').textContent();
  console.log('  /app/menu has Espresso:', menuText.includes('Espresso'));
  console.log('  /app/menu has Latte:', menuText.includes('Latte'));
  console.log('  /app/menu has Cappuccino:', menuText.includes('Cappuccino'));
  console.log('  /app/menu has Croissant:', menuText.includes('Croissant'));
  await cp.screenshot({ path: '/tmp/audit/p2-1-menu.png' });

  // Find add buttons (locator with text "Add")
  const addBtns = cp.locator('button').filter({ hasText: /^Add$/ });
  const addCount = await addBtns.count();
  console.log('  Add buttons:', addCount);
  if (addCount >= 2) {
    await addBtns.nth(0).click();
    await cp.waitForTimeout(400);
    await addBtns.nth(1).click();
    await cp.waitForTimeout(400);
    console.log('  Added 2 items');
  }
  await cp.screenshot({ path: '/tmp/audit/p2-2-cart.png' });

  // Look for "View cart" or "Pay" button
  const payBtn = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const cands = btns.filter(b => {
      const t = b.textContent.trim();
      return /View cart|^Pay |Open cart|Cart|Place order/.test(t);
    });
    if (cands.length) { cands[0].click(); return { ok: true, text: cands[0].textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 25) };
  });
  console.log('  Cart/Pay click:', JSON.stringify(payBtn));
  await cp.waitForTimeout(2000);

  // If cart page open, click Pay/Proceed
  const pay2 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Pay |Proceed|Place order|Checkout/.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Pay click 2:', JSON.stringify(pay2));
  await cp.waitForTimeout(3000);
  await cp.screenshot({ path: '/tmp/audit/p2-3-payment.png' });

  // Select Cash + confirm
  const dialog = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { hasDialog: false, body: document.body.textContent.substring(0, 200) };
    const all = Array.from(d.querySelectorAll('button, label, [role="radio"], [data-state]'));
    const cash = all.find(e => /Cash/i.test(e.textContent));
    if (cash) cash.click();
    return { hasDialog: true, cashClicked: !!cash, content: d.textContent.substring(0, 300) };
  });
  console.log('  Dialog:', JSON.stringify(dialog));
  await cp.waitForTimeout(1500);

  const confirm = await cp.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { ok: false };
    const btns = Array.from(d.querySelectorAll('button'));
    const t = btns.find(b => /Pay|Confirm|Place|Complete|Submit/i.test(b.textContent) && !/disabled/i.test(b.className));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim(), disabled: t.disabled }; }
    return { ok: false, all: btns.map(b => `${b.textContent.trim()}:disabled=${b.disabled}`) };
  });
  console.log('  Confirm:', JSON.stringify(confirm));
  await cp.waitForTimeout(5000);
  await cp.screenshot({ path: '/tmp/audit/p2-4-after-order.png' });

  const finalText = await cp.locator('body').textContent();
  console.log('  After order has "Order placed":', /order placed|placed successfully|placed!|success/i.test(finalText));
  console.log('  After order has "Hermes":', finalText.includes('Hermes'));
  console.log('  Customer final URL:', cp.url());

  await cctx.close();

  // ===== PHASE C: OWNER sees order =====
  console.log('\n========== PHASE C: Owner sees the order ==========');
  const octx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op2 = await octx2.newPage();
  op2.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  await op2.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(1000);
  await op2.locator('input#email').fill(OWN);
  await op2.locator('input#password').fill(PASS);
  await op2.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await op2.waitForTimeout(5000);
  console.log('[owner] signed in, URL =', op2.url());

  await op2.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(4000);
  const orderText = await op2.locator('body').textContent();
  console.log('  /owner/orders:');
  console.log('    Has "Espresso" or "Latte":', /Espresso|Latte/.test(orderText));
  console.log('    Has "placed":', /placed/i.test(orderText));
  console.log('    Has "Hermes Test Cafe":', orderText.includes('Hermes Test Cafe'));
  console.log('    Has customer email:', orderText.includes('hermes-customer'));
  await op2.screenshot({ path: '/tmp/audit/p2-5-owner-orders.png' });

  // Try clicking the order or accept
  const accept = await op2.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /^Accept$|Accept order|Accept button/i.test(b.textContent.trim()));
    if (t) { t.click(); return { ok: true, text: t.textContent.trim() }; }
    return { ok: false, all: btns.map(b => b.textContent.trim()).filter(Boolean).slice(0, 30) };
  });
  console.log('  Accept click:', JSON.stringify(accept));
  await op2.waitForTimeout(3000);
  await op2.screenshot({ path: '/tmp/audit/p2-6-after-accept.png' });

  const finalOwner = await op2.locator('body').textContent();
  console.log('    After accept has "accepted":', /accepted|ACCEPTED/i.test(finalOwner));

  await octx2.close();
  await browser.close();
  console.log('\n========== DONE — now verify in local DB ==========');
})();
