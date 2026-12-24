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

  test('seeded customer can sign in, see tenant badge, and view scoped inbounds', async ({ page }) => {
    await page.goto('http://127.0.0.1:5174/login');
    await page.getByLabel(/^email$/i).fill('portal.apex@example.com');
    await page.getByLabel(/^password$/i).fill(process.env.SEED_SAMPLE_PASSWORD ?? 'DemoPass#2026');
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/inbounds/);
    await expect(page.getByText('Apex Athletics LLC')).toBeVisible();
  });
});