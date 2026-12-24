import { expect, test } from '@playwright/test';

test.describe('customer portal authentication', () => {
  test('login page loads', async ({ page }) => {
    await page.goto('http://127.0.0.1:5174/login');
    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
  });

  test('protected routes redirect to portal login', async ({ page }) => {
    await page.goto('http://127.0.0.1:5174/inbounds');
    await expect(page).toHaveURL(/\/login/);
  });
});