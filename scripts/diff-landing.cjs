// Full visual diff: screenshot BOTH landings at 1440x900 and at 390x800
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const shots = [
    { route: '/#/', name: 'cust', vp: { width: 1440, height: 900 } },
    { route: '/#/for-cafes', name: 'owner', vp: { width: 1440, height: 900 } },
  ];

  for (const s of shots) {
    const ctx = await browser.newContext({ viewport: s.vp, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    await p.goto(APP + s.route, { waitUntil: 'networkidle' });
    await p.waitForTimeout(3000);
    await p.screenshot({ path: `/tmp/diff/${s.name}-fold.png` });
    await p.screenshot({ path: `/tmp/diff/${s.name}-full.png`, fullPage: true });
    console.log(`✓ ${s.name}`);
    await ctx.close();
  }
  await browser.close();
})();
