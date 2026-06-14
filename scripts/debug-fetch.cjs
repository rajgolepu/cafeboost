// Debug: check what sessionStorage has and try cafe fetch with anon only
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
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

  await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await cp.locator('input#email').fill(CUST);
  await cp.locator('input#password').fill(PASS);
  await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in/i }).first().click();
  await cp.waitForTimeout(5000);

  const dbg = await cp.evaluate(async () => {
    const SUPABASE_URL = 'http://127.0.0.1:54321';
    const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

    // 1. Check session storage
    const ssKeys = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      const v = sessionStorage.getItem(k);
      ssKeys.push({ k, len: v?.length, hasToken: v?.includes('access_token') });
    }

    // 2. Try fetching cafes with anon only
    const anonRes = await fetch(`${SUPABASE_URL}/rest/v1/cafes?select=id,name,slug&limit=10`, {
      headers: { apikey: ANON },
    });
    const anonBody = await anonRes.text();

    // 3. Try with auth (extract token)
    let access = null;
    for (let i = 0; i < sessionStorage.length; i++) {
      const v = sessionStorage.getItem(sessionStorage.key(i));
      try { const p = JSON.parse(v); if (p?.access_token) { access = p.access_token; break; } } catch {}
    }
    let authRes = null, authBody = null;
    if (access) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/cafes?select=id,name,slug&limit=10`, {
        headers: { apikey: ANON, Authorization: `Bearer ${access}` },
      });
      authRes = r.status;
      authBody = await r.text();
    }

    return {
      ssKeys,
      hasAccess: !!access,
      anonStatus: anonRes.status,
      anonBody: anonBody.substring(0, 800),
      authStatus: authRes,
      authBody: authBody ? authBody.substring(0, 800) : null,
    };
  });
  console.log(JSON.stringify(dbg, null, 2));

  await browser.close();
})();
