const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  p.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning') {
      errors.push(`${m.type()}: ${m.text().substring(0, 300)}`);
    }
  });
  await p.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3500);

  console.log('=== ERRORS ===');
  errors.forEach(e => console.log(e));

  // What's in the body?
  const bodyText = await p.locator('body').textContent();
  console.log('\n=== BODY TEXT (first 500) ===');
  console.log(bodyText.substring(0, 500));

  // Header HTML
  const headerHTML = await p.locator('header').innerHTML().catch(() => 'NO HEADER');
  console.log('\n=== HEADER HTML (first 800) ===');
  console.log(headerHTML.substring(0, 800));

  await browser.close();
})();
