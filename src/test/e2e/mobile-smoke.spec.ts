import { test, expect } from '@playwright/test';

/**
 * Mobile smoke — real assertions at a phone viewport (390x844).
 *
 * Follow-up to the 2026-09-12 smartphone report. Locks in the invariants that
 * actually matter on a phone and that a desktop-only suite misses:
 *   - the landing renders with no JS errors (a broken module shows as a
 *     blank/broken page on mobile far more often than on desktop)
 *   - nothing forces horizontal scrolling (the classic phone layout breakage)
 *   - the primary CTA is a usable touch target (>= 44px)
 */
const IPHONE = { width: 390, height: 844 };

test.describe('Mobile smoke', () => {
  test.use({ viewport: IPHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('landing renders cleanly on a phone viewport', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto('/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);

    const layout = await page.evaluate(() => {
      const de = document.documentElement;
      const cta = Array.from(document.querySelectorAll('a[href*="discover"]'))
        .map((el) => el.getBoundingClientRect().height)
        .filter((h) => h > 0);
      return {
        scrollWidth: de.scrollWidth,
        clientWidth: de.clientWidth,
        textLength: (document.body.innerText || '').length,
        ctaMaxHeight: cta.length ? Math.max(...cta) : 0,
      };
    });

    expect(errors, `console/page errors on mobile landing: ${errors.join(' | ')}`).toHaveLength(0);
    expect(layout.textLength).toBeGreaterThan(500); // real content, not a blank shell
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1); // no h-scroll
    expect(layout.ctaMaxHeight).toBeGreaterThanOrEqual(44); // tappable primary CTA
  });
});
