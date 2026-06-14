// PROPER E2E — slug-based cafe injection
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

  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [err]', e.message.substring(0, 150)));

  // Sign in as customer
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);
  console.log('[customer] signed in, URL =', cp.url());

  // Inject Hermes Test Cafe by slug
  const hermes = await cp.evaluate(async () => {
    const SUPABASE_URL = 'http://127.0.0.1:54321';
    const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
    const ss = sessionStorage;
    let access = null;
    for (let i = 0; i < ss.length; i++) {
      const v = ss.getItem(ss.key(i));
      try { const p = JSON.parse(v); if (p?.access_token) { access = p.access_token; break; } } catch {}
    }
    if (!access) return { err: 'no token' };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/cafes?slug=eq.hermes-cafe-1781388115768&select=*`, {
      headers: { apikey: ANON, Authorization: `Bearer ${access}` },
    });
    const arr = await r.json();
    if (!arr || !arr.length) return { err: 'no cafe for slug', status: r.status };
    const c = arr[0];
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify(c));
    return { ok: true, cafeId: c.id, name: c.name, slug: c.slug };
  });
  console.log('  Cafe inject:', JSON.stringify(hermes));

  // Go to menu
  await cp.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(3500);
  const menuText = await cp.locator('body').textContent();
  console.log('  /app/menu has Espresso:', menuText.includes('Espresso'));
  console.log('  /app/menu has Latte:', menuText.includes('Latte'));
  console.log('  /app/menu has Cappuccino:', menuText.includes('Cappuccino'));
  console.log('  /app/menu has Croissant:', menuText.includes('Croissant'));
  await cp.screenshot({ path: '/tmp/audit/p3-menu.png' });

  // Add buttons
  const addBtns = cp.locator('button').filter({ hasText: /^Add$/ });
  const addCount = await addBtns.count();
  console.log('  Add buttons:', addCount);
  for (let i = 0; i < Math.min(3, addCount); i++) {
    await addBtns.nth(i).click();
    await cp.waitForTimeout(300);
  }
  console.log('  Clicked', Math.min(3, addCount), 'Add buttons');
  await cp.waitForTimeout(1500);
  await cp.screenshot({ path: '/tmp/audit/p3-cart.png' });

  // View cart / Pay
  const pay1 = await cp.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const t = btns.find(b => /View cart|^Pay |Open cart|Cart/.test(b.textContent.trim()));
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
  await cp.screenshot({ path: '/tmp/audit/p3-pay.png' });

  // Cash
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
    return { ok: false, all: btns.map(b => `${b.textContent.trim()}:disabled=${b.disabled}`) };
  });
  console.log('  Confirm:', JSON.stringify(confirm));
  await cp.waitForTimeout(5000);
  await cp.screenshot({ path: '/tmp/audit/p3-after.png' });

  const finalText = await cp.locator('body').textContent();
  console.log('  Final URL:', cp.url());
  console.log('  Has "Order placed":', /order placed|placed successfully|placed!|confirmed/i.test(finalText));

  await cctx.close();
  await browser.close();
  console.log('\n========== DONE ==========');
})();
