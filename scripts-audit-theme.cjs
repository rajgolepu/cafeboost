// Phase 1 verification: theme bug fixed?
// 1. Landing page in DARK device mode → should be dark
// 2. Landing page in LIGHT device mode → should be light
// 3. Customer page in DARK device mode → should be dark (already works)
// 4. Customer page in LIGHT device mode → should be light
// 5. Theme toggle on customer page → respects user override
// 6. No FOUC — class set BEFORE React renders

const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const results = {};
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  const APP = process.env.APP_URL || 'http://127.0.0.1:8080';

  async function newPage(colorScheme) {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: colorScheme,
    });
    const page = await ctx.newPage();
    const logs = [];
    page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', e => logs.push(`[ERROR] ${e.message}`));
    return { page, ctx, logs };
  }

  async function getThemeState(page) {
    return await page.evaluate(() => {
      const html = document.documentElement;
      return {
        htmlClass: html.className,
        hasDarkClass: html.classList.contains('dark'),
        bgColor: getComputedStyle(document.body).backgroundColor,
        fgColor: getComputedStyle(document.body).color,
        themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
        localStorage: localStorage.getItem('cafeboost:theme'),
        matchMediaDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      };
    });
  }

  // TEST 1: Landing in DARK device mode
  console.log('TEST 1: Landing (/) in DARK device mode');
  let { page, ctx, logs } = await newPage('dark');
  await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(500);
  let state = await getThemeState(page);
  results.landing_dark = state;
  await page.screenshot({ path: '/tmp/audit/06-landing-dark-fix.png', fullPage: false });
  console.log('  hasDarkClass:', state.hasDarkClass, '  bgColor:', state.bgColor);
  await ctx.close();

  // TEST 2: Landing in LIGHT device mode
  console.log('TEST 2: Landing (/) in LIGHT device mode');
  ({ page, ctx, logs } = await newPage('light'));
  await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(500);
  state = await getThemeState(page);
  results.landing_light = state;
  await page.screenshot({ path: '/tmp/audit/07-landing-light-fix.png', fullPage: false });
  console.log('  hasDarkClass:', state.hasDarkClass, '  bgColor:', state.bgColor);
  await ctx.close();

  // TEST 3: Customer page in DARK device mode
  console.log('TEST 3: /app/menu in DARK device mode (logged in as customer test)');
  ({ page, ctx, logs } = await newPage('dark'));
  // Sign in as test customer
  await page.goto(APP + '/auth', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  try {
    await page.locator('input[type="email"]').fill('hermes-customer-test@cafeboost.test');
    await page.locator('input[type="password"]').fill('TestPass123!');
    await page.locator('button:has-text("Sign in"), button:has-text("Log in"), button[type="submit"]').first().click();
    await page.waitForTimeout(2000);
  } catch (e) {
    console.log('  Sign-in failed, using direct nav:', e.message);
  }
  await page.goto(APP + '/app/menu', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(1500);
  state = await getThemeState(page);
  results.menu_dark = state;
  await page.screenshot({ path: '/tmp/audit/08-menu-dark-fix.png', fullPage: false });
  console.log('  hasDarkClass:', state.hasDarkClass, '  bgColor:', state.bgColor);
  await ctx.close();

  // TEST 4: Customer page in LIGHT device mode
  console.log('TEST 4: /app/menu in LIGHT device mode');
  ({ page, ctx, logs } = await newPage('light'));
  await page.goto(APP + '/auth', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  try {
    await page.locator('input[type="email"]').fill('hermes-customer-test@cafeboost.test');
    await page.locator('input[type="password"]').fill('TestPass123!');
    await page.locator('button:has-text("Sign in"), button:has-text("Log in"), button[type="submit"]').first().click();
    await page.waitForTimeout(2000);
  } catch (e) {}
  await page.goto(APP + '/app/menu', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(1500);
  state = await getThemeState(page);
  results.menu_light = state;
  await page.screenshot({ path: '/tmp/audit/09-menu-light-fix.png', fullPage: false });
  console.log('  hasDarkClass:', state.hasDarkClass, '  bgColor:', state.bgColor);
  await ctx.close();

  // TEST 5: FOUC check — read the HTML at multiple points during page load
  console.log('TEST 5: FOUC check — HTML class set before React renders');
  const ctxFouc = await browser.newContext({ colorScheme: 'dark' });
  const pageFouc = await ctxFouc.newPage();
  const events = [];
  pageFouc.on('domcontentloaded', async () => {
    const cls = await pageFouc.evaluate(() => document.documentElement.className);
    events.push({ at: 'domcontentloaded', class: cls });
  });
  await pageFouc.goto(APP + '/', { waitUntil: 'load', timeout: 15000 });
  events.push({ at: 'after_load', class: await pageFouc.evaluate(() => document.documentElement.className) });
  await pageFouc.waitForTimeout(500);
  events.push({ at: 'after_500ms', class: await pageFouc.evaluate(() => document.documentElement.className) });
  results.fouc_events = events;
  console.log('  Events:', JSON.stringify(events));
  await ctxFouc.close();

  await browser.close();
  fs.writeFileSync('/tmp/audit/theme-fix-results.json', JSON.stringify(results, null, 2));
  console.log('\nResults saved to /tmp/audit/theme-fix-results.json');
  console.log('\n=== VERDICT ===');
  console.log('  Landing dark  :', results.landing_dark.hasDarkClass ? '✓' : '✗');
  console.log('  Landing light :', !results.landing_light.hasDarkClass ? '✓' : '✗');
  console.log('  Menu dark     :', results.menu_dark.hasDarkClass ? '✓' : '✗');
  console.log('  Menu light    :', !results.menu_light.hasDarkClass ? '✓' : '✗');
  console.log('  FOUC          :', events[0]?.class?.includes('dark') ? '✓' : '✗');
})();
