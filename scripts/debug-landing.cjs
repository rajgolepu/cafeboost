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
  p.on('pageerror', e => console.log('  [err]', e.message.substring(0, 100)));

  await p.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);

  // Inspect all nav links
  const navInfo = await p.evaluate(() => {
    const navs = Array.from(document.querySelectorAll('header nav, header a, nav a'));
    return navs.map(n => ({ tag: n.tagName, text: n.textContent.trim().substring(0, 50), href: n.getAttribute('href') }));
  });
  console.log('Header nav elements:');
  navInfo.forEach(n => console.log(' ', JSON.stringify(n)));

  // Get the search button on mobile
  await ctx.close();
  const mctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const mp = await mctx.newPage();
  await mp.goto(APP + '/#/', { waitUntil: 'networkidle' });
  await mp.waitForTimeout(2500);

  const mobileInfo = await mp.evaluate(() => {
    const headerHeight = document.querySelector('header')?.getBoundingClientRect().height;
    const phone = document.querySelector('[class*="rounded-\\[44px\\]"], [class*="rounded-\\[40px\\]"]');
    const phoneBox = phone?.getBoundingClientRect();
    const searchBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Go');
    const searchBox = searchBtn?.getBoundingClientRect();
    return {
      headerHeight,
      phoneBox: phoneBox ? { top: phoneBox.top, left: phoneBox.left, width: phoneBox.width, height: phoneBox.height, display: phoneBox.width > 0 ? 'visible' : 'hidden' } : null,
      searchBox: searchBox ? { top: searchBox.top, left: searchBox.left, width: searchBox.width, height: searchBox.height } : null,
    };
  });
  console.log('\nMobile layout:');
  console.log(JSON.stringify(mobileInfo, null, 2));
  await mp.screenshot({ path: '/tmp/landing-fix/customer-mobile-detail.png' });
  await mctx.close();

  await browser.close();
})();
