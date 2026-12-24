import { expect, test } from '@playwright/test';

test.describe('staff authentication', () => {
  test('login page renders and protected routes redirect', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /staff sign in/i })).toBeVisible();
    await page.goto('/inbounds');
    await expect(page).toHaveURL(/\/login/);
  });

  test('seed Operations Admin can sign in and open Inbounds', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/work email/i).fill(process.env.SEED_ADMIN_EMAIL ?? 'admin@warehouserepublic.com');
    await page.getByLabel(/^password$/i).fill(process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdmin#2026');
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/inbounds/);
    await expect(page.getByRole('heading', { name: /inbounds/i })).toBeVisible();
  });
});