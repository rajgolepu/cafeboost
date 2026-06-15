const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'], headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  const h1 = await p.locator('h1').first().textContent();
  console.log('H1 text:', JSON.stringify(h1));
  const h1HTML = await p.locator('h1').first().innerHTML();
  console.log('H1 HTML length:', h1HTML.length);
  await p.screenshot({ path: '/tmp/diff/cust-headline.png', clip: { x: 0, y: 80, width: 800, height: 400 } });
  await browser.close();
})();
