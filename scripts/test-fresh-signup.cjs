// Sign in, then immediately query DB via Supabase JS client
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('response', async r => {
    if (r.url().includes('admin/users') || (r.url().includes('token') && r.status() === 200)) {
      try {
        const body = await r.text();
        console.log(`[${r.status()}]`, r.url().substring(0, 100), '|', body.substring(0, 300));
      } catch {}
    }
    if (r.url().includes('signup') || r.url().includes('signup_with_password')) {
      try {
        const body = await r.text();
        console.log(`[SIGNUP ${r.status()}]`, r.url().substring(0, 100), '|', body.substring(0, 200));
      } catch {}
    }
  });

  // Use a fresh email to test
  const testEmail = `audit-test-${Date.now()}@gmail.com`;
  const testPass = 'AuditPass123!';

  await page.goto(H('/auth'), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  // Click "Create account" to switch to signup mode
  const createBtn = page.locator('button:has-text("Create account")').first();
  if (await createBtn.count() > 0) {
    await createBtn.click();
    await page.waitForTimeout(500);
  }
  await page.locator('input#full_name').fill('Audit Test');
  await page.locator('input#email').fill(testEmail);
  await page.locator('input#password').fill(testPass);
  await page.locator('button[type="submit"]').filter({ hasText: /Create account|Sign up/i }).first().click();
  console.log('Clicked signup, waiting...');
  await page.waitForTimeout(5000);
  console.log('URL after signup:', page.url());

  // Check session
  const sess = await page.evaluate(() => {
    const ss = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      ss[k] = (sessionStorage.getItem(k) || '').substring(0, 200);
    }
    return ss;
  });
  console.log('Session storage after signup:');
  Object.entries(sess).forEach(([k, v]) => console.log(`  ${k} = ${v}`));

  // Try the admin API to see all users
  const users = await page.evaluate(async () => {
    // Direct call to supabase admin API would need service role key
    // Try fetching from a public-ish endpoint
    return 'n/a';
  });
  console.log('Users via admin API:', users);

  await browser.close();
  console.log('\nDone. Email was:', testEmail);
})();
