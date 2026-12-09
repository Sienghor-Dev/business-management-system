import { expect, test } from '@playwright/test';

// Google's consent screen links to these pages, so they must open for anyone, signed in or not.
test('About and Privacy open without signing in, and the sign-in page links to them', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible();
  await expect(page.getByText('Limited Use requirements')).toBeVisible();
  await expect(page).toHaveURL(/\/privacy$/);

  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'Business Management System', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/about$/);

  await page.goto('/login');
  await page.getByRole('main').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
});
