import { expect, test } from '@playwright/test';

test('root redirects to Japanese home page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/ja$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('NovaCRM へようこそ');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
});

test('can switch to English', async ({ page }) => {
  await page.goto('/ja');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to NovaCRM');
});
