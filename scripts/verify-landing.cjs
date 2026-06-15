// Screenshot both landing pages on desktop + mobile to verify fixes
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const checks = [
    { route: '/', name: 'customer-landing', viewport: { width: 1280, height: 800 } },
    { route: '/', name: 'customer-landing-mobile', viewport: { width: 375, height: 800 } },
    { route: '/for-cafes', name: 'owner-landing', viewport: { width: 1280, height: 800 } },
    { route: '/for-cafes', name: 'owner-landing-mobile', viewport: { width: 375, height: 800 } },
  ];

  for (const c of checks) {
    const ctx = await browser.newContext({ viewport: c.viewport });
    const p = await ctx.newPage();
    p.on('pageerror', e => console.log(`  [${c.name} err]`, e.message.substring(0, 100)));
    await p.goto(APP + '/#' + c.route, { waitUntil: 'networkidle' });
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `/tmp/landing-fix/${c.name}.png`, fullPage: false });
    console.log(`✓ ${c.name}.png`);
    await ctx.close();
  }

  // Test nav link click
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await p.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  // Click "How it works" nav link
  const navResult = await p.evaluate(() => {
    const links = Array.from(document.querySelectorAll('header a'));
    const how = links.find(a => a.textContent.trim() === 'How it works');
    if (!how) return { found: false };
    how.click();
    return { found: true, href: how.getAttribute('href') };
  });
  console.log('Click "How it works":', JSON.stringify(navResult));
  await p.waitForTimeout(2000);
  const scrollY = await p.evaluate(() => window.scrollY);
  console.log('  scrolled to Y:', scrollY, '(should be > 0 if scroll worked)');
  const url = p.url();
  console.log('  URL after click:', url);
  // Page should still be at /, not 404
  const has404 = await p.locator('text=/404|not found|page not found/i').count();
  console.log('  Has 404 text:', has404 > 0);
  await p.screenshot({ path: '/tmp/landing-fix/after-nav-click.png', fullPage: false });
  await ctx.close();

  await browser.close();
  console.log('Done');
})();
