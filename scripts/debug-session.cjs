// Debug: does session persist across page navigations?
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('[err]', e.message));

  console.log('1. Sign in as owner');
  await page.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.locator('input#email').fill('hermes-owner-1781388113173@gmail.com');
  await page.locator('input#password').fill('TestPass123!');
  await page.locator('form button[type="submit"]').filter({ hasText: /Sign in|Log in/i }).first().click();
  await page.waitForTimeout(3500);
  console.log('   URL after signin:', page.url());

  // Check storage
  let storage = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out[k] = (localStorage.getItem(k) || '').substring(0, 80);
    }
    return out;
  });
  console.log('\n2. localStorage after signin:');
  Object.entries(storage).forEach(([k, v]) => console.log(`   ${k.padEnd(50)} = ${v}`));

  // Check if session is set in supabase
  const sessionInfo = await page.evaluate(async () => {
    const m = await import('/src/integrations/supabase/client.ts');
    const { data } = await m.supabase.auth.getSession();
    return { hasSession: !!data.session, userEmail: data.session?.user?.email };
  }).catch(e => ({ error: e.message }));
  console.log('\n3. Supabase session:', sessionInfo);

  console.log('\n4. Navigate to /owner/menu (same tab)');
  await page.goto(H('/owner/menu'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  console.log('   URL:', page.url());
  const h1 = await page.locator('h1').first().textContent();
  console.log('   h1:', h1);

  console.log('\n5. Navigate via in-app link to /dashboard');
  await page.goto(H('/dashboard'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  console.log('   URL:', page.url());
  const h1b = await page.locator('h1').first().textContent();
  console.log('   h1:', h1b);

  await page.screenshot({ path: '/tmp/audit/v4-debug.png' });

  await browser.close();
})();
