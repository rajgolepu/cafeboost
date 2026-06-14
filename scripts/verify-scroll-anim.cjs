// Verify scroll-triggered animations work (not just on-mount)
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
  await p.waitForTimeout(2000);

  // BEFORE scroll: perks should be invisible (opacity 0)
  const before = await p.evaluate(() => {
    const perks = document.getElementById('perks');
    if (!perks) return { err: 'no perks section' };
    const cards = perks.querySelectorAll('[class*="grid"] > *');
    const sample = cards[0];
    const style = sample ? window.getComputedStyle(sample) : null;
    return {
      count: cards.length,
      firstOpacity: style?.opacity,
      firstTransform: style?.transform,
    };
  });
  console.log('BEFORE scroll (perks cards):', JSON.stringify(before));

  // Scroll to perks
  await p.evaluate(() => document.getElementById('perks')?.scrollIntoView({ behavior: 'instant' }));
  await p.waitForTimeout(1500);

  const after = await p.evaluate(() => {
    const perks = document.getElementById('perks');
    if (!perks) return { err: 'no perks section' };
    const cards = perks.querySelectorAll('[class*="grid"] > *');
    const sample = cards[0];
    const style = sample ? window.getComputedStyle(sample) : null;
    return {
      count: cards.length,
      firstOpacity: style?.opacity,
      firstTransform: style?.transform,
    };
  });
  console.log('AFTER scroll (perks cards):', JSON.stringify(after));

  // Now check "How it works" — was no animations before
  await p.evaluate(() => document.getElementById('how')?.scrollIntoView({ behavior: 'instant' }));
  await p.waitForTimeout(1500);
  const how = await p.evaluate(() => {
    const how = document.getElementById('how');
    if (!how) return { err: 'no how section' };
    const steps = how.querySelectorAll('.grid > div');
    const sample = steps[0];
    const style = sample ? window.getComputedStyle(sample) : null;
    return {
      stepCount: steps.length,
      firstOpacity: style?.opacity,
      firstTransform: style?.transform,
    };
  });
  console.log('AFTER scroll to "How it works":', JSON.stringify(how));

  await browser.close();
})();
