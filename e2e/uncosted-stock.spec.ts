import { expect, test } from '@playwright/test';

/**
 * Upgrading from Free with stock on hand: the dashboard warns that the stock has no cost, and
 * "Set their cost" lands on Opening balances with those products listed in the inventory valuation.
 */
test('uncosted stock warning after upgrading to Finance', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Uncosted Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Dara Kim');
  await page.getByRole('textbox', { name: 'Email' }).fill(`uncosted-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  // On Free: a product with 6 units of initial stock (Free cannot record a cost).
  const me = await (await page.request.get('/api/v1/me')).json();
  const orgId = me.data.memberships[0].organizationId as string;
  const created = await page.request.post('/api/v1/products', {
    headers: { 'X-Organization-Id': orgId, Origin: 'http://localhost:5180' },
    data: { name: 'Jasmine rice 25kg', sku: `JR-${Date.now()}`, sellingPrice: '30000', initialStock: '6' },
  });
  expect(created.status()).toBe(201);
  await page.reload();
  await expect(page.getByTestId('uncosted-stock')).toHaveCount(0); // no warning without Finance

  await page.goto('/settings/subscription');
  await page.locator('.plan', { has: page.getByRole('heading', { name: 'Business', exact: true }) }).getByRole('button', { name: /Start 14-day free trial/ }).click();
  await expect(page.getByText(/Trial started/)).toBeVisible();

  await page.goto('/');
  const alert = page.getByTestId('uncosted-stock');
  await expect(alert).toContainText('1 product in stock has no cost');
  await expect(alert).toContainText('Jasmine rice 25kg');
  await alert.getByRole('button', { name: 'Set their cost' }).click();

  await expect(page).toHaveURL(/\/finance\/closing\?value=uncosted/);
  await expect(page.locator('.obline.inv', { hasText: 'Jasmine rice 25kg' })).toContainText('× 6');
  expect(errors).toEqual([]);
});
