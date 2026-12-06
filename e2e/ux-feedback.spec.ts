import { expect, test } from '@playwright/test';

/** Feedback users must always get: failed sign-in says why, and a cart line can be removed in one tap. */
test('sign-in with an unknown account explains the failure', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill(`nobody-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('whatever-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
});

test('a product can be removed from the cart whatever its quantity', async ({ page }) => {
  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Cart Shop');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Kim Chea');
  await page.getByRole('textbox', { name: 'Email' }).fill(`cart-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  for (const [name, sku] of [['Iced tea', 'TEA'], ['Bread', 'BRD']]) {
    expect((await page.request.post('/api/v1/products', { headers, data: { name, sku: `${sku}-${Date.now()}`, sellingPrice: '2000', initialStock: '20' } })).status()).toBe(201);
  }
  await page.goto('/pos');
  for (let i = 0; i < 4; i++) await page.locator('.tile', { hasText: 'Iced tea' }).click();
  await page.locator('.tile', { hasText: 'Bread' }).click();
  await page.getByRole('button', { name: 'Remove Iced tea' }).click();
  await expect(page.locator('.line', { hasText: 'Iced tea' })).toHaveCount(0);
  await expect(page.locator('.line', { hasText: 'Bread' })).toHaveCount(1);
  await expect(page.locator('.sums__total')).toContainText('2,000');
});
