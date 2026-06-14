// UI-driven signup for customer + owner
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  // === 1. Customer signup via UI ===
  console.log('=== 1. Customer signup via /auth ===');
  const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cp = await cctx.newPage();
  cp.on('pageerror', e => console.log('  [pageerror]', e.message));
  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  // Click "Create account" to switch to signup mode
  const createBtn = cp.locator('button:has-text("Create account")').first();
  if (await createBtn.count() > 0) {
    await createBtn.click();
    await cp.waitForTimeout(800);
  }
  const custEmail = `hermes-customer-${Date.now()}@gmail.com`;
  await cp.locator('input#full_name').fill('Hermes Test Customer');
  await cp.locator('input#email').fill(custEmail);
  await cp.locator('input#password').fill('TestPass123!');
  await cp.locator('button[type="submit"]:has-text("Create"), button:has-text("Create account")').first().click();
  await cp.waitForTimeout(3000);
  const custUrl = cp.url();
  const custStorage = await cp.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.includes('sb-') || k.includes('supabase'))) out[k.substring(0, 30)] = 'present';
    }
    return out;
  });
  console.log('  Customer URL after signup:', custUrl);
  console.log('  Customer sb-* keys:', Object.keys(custStorage));
  await cctx.close();

  // === 2. Owner signup via /for-cafes/auth ===
  console.log('\n=== 2. Owner signup via /for-cafes/auth ===');
  const octx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const op = await octx.newPage();
  op.on('pageerror', e => console.log('  [pageerror]', e.message));
  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(1000);
  // Switch to signup mode
  const oCreateBtn = op.locator('button:has-text("Create account"), button:has-text("Start free"), button:has-text("Sign up")').first();
  if (await oCreateBtn.count() > 0) {
    await oCreateBtn.click();
    await op.waitForTimeout(800);
  }
  const ownEmail = `hermes-owner-${Date.now()}@gmail.com`;
  await op.locator('input#full_name').fill('Hermes Test Owner');
  await op.locator('input#email').fill(ownEmail);
  await op.locator('input#password').fill('TestPass123!');
  // Step 1 submit
  await op.locator('button[type="submit"]').first().click();
  await op.waitForTimeout(2500);
  // Step 2: cafe details
  const step2Url = op.url();
  console.log('  After step 1 submit, URL:', step2Url);
  if (step2Url.includes('for-cafes/auth')) {
    const cafeName = op.locator('input#cafe_name');
    const cafeSlug = op.locator('input#cafe_slug');
    if (await cafeName.count() > 0) {
      await cafeName.fill('Hermes Test Cafe');
      await cafeSlug.fill(`hermes-cafe-${Date.now()}`);
      const cafeCity = op.locator('input#cafe_city');
      if (await cafeCity.count() > 0) await cafeCity.fill('Hyderabad');
      const cafeDesc = op.locator('input#cafe_desc, textarea#cafe_desc');
      if (await cafeDesc.count() > 0) await cafeDesc.fill('Test cafe for E2E audits');
      // Find the launch button
      const launchBtn = op.locator('button:has-text("Launch"), button:has-text("Create"), button[type="submit"]:not(:has-text("Sign"))').last();
      await launchBtn.click();
      await op.waitForTimeout(3000);
    }
  }
  const ownUrl = op.url();
  const ownStorage = await op.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.includes('sb-') || k.includes('supabase'))) out[k.substring(0, 30)] = 'present';
    }
    return out;
  });
  console.log('  Owner URL after signup:', ownUrl);
  console.log('  Owner sb-* keys:', Object.keys(ownStorage));

  await op.screenshot({ path: '/tmp/audit/v3-owner-after-signup.png' });
  await cp.screenshot({ path: '/tmp/audit/v3-customer-after-signup.png' }).catch(() => {});

  await browser.close();
  console.log('\n=== Summary ===');
  console.log('  Customer:', custEmail, '→', custUrl);
  console.log('  Owner:   ', ownEmail, '→', ownUrl);
})();
