// Screenshot mobile to verify the new search bar layout
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'], headless: true,
  });
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const p = await ctx.newPage();
  await p.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  await p.screenshot({ path: '/tmp/diff/cust-mobile-final.png' });

  // Get search layout info
  const search = await p.evaluate(() => {
    const form = document.querySelector('form');
    if (!form) return { err: 'no form' };
    const input = form.querySelector('input[type="text"]');
    const btn = form.querySelector('button[type="submit"]');
    const ib = input?.getBoundingClientRect();
    const bb = btn?.getBoundingClientRect();
    return {
      input: ib ? { width: ib.width, height: ib.height, top: ib.top } : null,
      button: bb ? { width: bb.width, height: bb.height, top: bb.top, text: btn.textContent.trim() } : null,
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  console.log(JSON.stringify(search, null, 2));
  await browser.close();
})();
