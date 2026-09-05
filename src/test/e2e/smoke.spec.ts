import { test, expect } from '@playwright/test';

test('has title', async ({ page }) => {
  await page.goto('/');

  // Expect a title "to contain" a substring.
  await expect(page).toHaveTitle(/CafeBoost/);
});

test('can navigate to login', async ({ page }) => {
  // Customer auth is phone-OTP only — the page must offer the mobile field.
  await page.goto('/#/auth');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await expect(page.getByText('Mobile number')).toBeVisible();
});
