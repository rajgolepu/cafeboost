import { test, expect } from '@playwright/test';

test('has title', async ({ page }) => {
  await page.goto('/');

  // Expect a title "to contain" a substring.
  await expect(page).toHaveTitle(/CafeBoost/);
});

test('can navigate to login', async ({ page }) => {
  await page.goto('/');

  // Click the get started button or similar if it exists
  // For now let's just try to go to /auth directly to see if it loads
  await page.goto('/#/auth');
  
  // Check for some text that should be on the auth page
  await expect(page.getByText(/Welcome back/i).or(page.getByText(/Join CafeBoost/i))).toBeVisible();
});
