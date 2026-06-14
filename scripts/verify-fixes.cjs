// Re-screenshot the fixed pages to verify
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu'],
    headless: true,
  });

  for (const mode of ['dark', 'light']) {
    console.log(`\n=== MODE: ${mode.toUpperCase()} ===`);

    // Customer — verify NoCafeSelected fix (no empty quotes)
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const cp = await cctx.newPage();
    await cp.goto(H('/auth'), { waitUntil: 'networkidle' });
    await cp.waitForTimeout(800);
    await cp.locator('input#email').fill('hermes-customer-1781388106688@gmail.com');
    await cp.locator('input#password').fill('TestPass123!');
    await cp.locator('form button[type="submit"]').filter({ hasText: /Sign in|Log in/i }).first().click();
    await cp.waitForTimeout(3000);
    await cp.goto(H('/app'), { waitUntil: 'networkidle' });
    await cp.waitForTimeout(1500);
    const cText = await cp.locator('body').textContent();
    const noCafesBug = cText.includes('No cafes match ""') || cText.includes('No cafes match "".');
    console.log(`  /app NoCafeSelected bug: ${noCafesBug ? '✗ STILL BUGGY' : '✓ fixed'}`);
    await cp.screenshot({ path: `/tmp/audit/v6-${mode}-app-fixed.png` });
    await cctx.close();

    // Owner — verify menu form + onboarding
    const octx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode });
    const op = await octx.newPage();
    await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
    await op.waitForTimeout(800);
    await op.locator('input#email').fill('hermes-owner-1781388113173@gmail.com');
    await op.locator('input#password').fill('TestPass123!');
    await op.locator('form button[type="submit"]').filter({ hasText: /Sign in|Log in/i }).first().click();
    await op.waitForTimeout(3000);
    await op.goto(H('/owner/menu'), { waitUntil: 'networkidle' });
    await op.waitForTimeout(1500);
    const oMenuText = await op.locator('body').textContent();
    const hasLabels = oMenuText.includes('CATEGORY') || oMenuText.includes('Category');
    console.log(`  /owner/menu has labels: ${hasLabels ? '✓' : '✗'}`);
    await op.screenshot({ path: `/tmp/audit/v6-${mode}-owner-menu-fixed.png` });

    await op.goto(H('/dashboard'), { waitUntil: 'networkidle' });
    await op.waitForTimeout(1500);
    const dashText = await op.locator('body').textContent();
    const redundantGone = !dashText.includes('Add at least one menu item to go live');
    console.log(`  /dashboard redundant copy gone: ${redundantGone ? '✓' : '✗ STILL REDUNDANT'}`);
    await op.screenshot({ path: `/tmp/audit/v6-${mode}-dashboard-fixed.png` });
    await octx.close();
  }
  await browser.close();
  console.log('\n✓ v6 verification complete');
})();
