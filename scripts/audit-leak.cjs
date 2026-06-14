const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  // Just load any page so origin is set
  await p.goto(APP, { waitUntil: 'domcontentloaded' });
  const result = await p.evaluate(async () => {
    const SUPABASE_URL = 'http://127.0.0.1:54321';
    const ANON = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
    const sensitive = ['gstin', 'razorpay_key_id', 'razorpay_key_secret', 'razorpay_mode', 'owner_user_id', 'phone', 'email'];
    const r = await fetch(`${SUPABASE_URL}/rest/v1/cafes_safe?select=*&limit=1`, { headers: { apikey: ANON } });
    const arr = await r.json();
    if (!arr.length) return { err: 'no cafe' };
    const row = arr[0];
    const out = {};
    for (const k of sensitive) out[k] = k in row ? row[k] : '(absent)';
    return { allKeys: Object.keys(row).length, sensitive: out, sampleName: row.name };
  });
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
})();
