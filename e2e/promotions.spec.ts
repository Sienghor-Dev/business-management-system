import { expect, test } from '@playwright/test';

/**
 * Promotions through the real UI on the Free plan: create "10% off, max 2 per sale", sell 3 at the POS
 * (2 discounted), add a 10% order discount and a customer name, and see the promotion on the receipt.
 */
test('promotion applied at the POS with a percentage order discount and customer name', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Promo Corner Shop');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Srey Mom');
  await page.getByRole('textbox', { name: 'Email' }).fill(`promo-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  expect((await page.request.post('/api/v1/products', { headers, data: { name: 'Fragrant Rice 5kg', sku: `FR-${Date.now()}`, sellingPrice: '20000', initialStock: '50' } })).status()).toBe(201);

  // Create the promotion.
  await page.goto('/promotions');
  await page.getByRole('button', { name: 'New promotion' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Rice week');
  await page.getByRole('textbox', { name: 'Percentage' }).fill('10');
  await page.getByPlaceholder('Add a product…').fill('Fragrant');
  await page.getByRole('option', { name: /Fragrant Rice 5kg/ }).click();
  await page.getByRole('textbox', { name: 'Limit: units per sale' }).fill('2');
  await page.getByRole('button', { name: 'Save promotion' }).click();
  await expect(page.getByText('Promotion saved')).toBeVisible();
  await expect(page.getByRole('row', { name: /Rice week/ })).toContainText('Running');

  // Sell 3: 2 units get 10% off (−4,000), then a 10% order discount.
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Fragrant Rice 5kg' });
  for (let i = 0; i < 3; i++) await tile.click();
  await expect(page.locator('.promo')).toContainText('Rice week');
  await expect(page.locator('.promo')).toContainText('4,000');
  await page.getByRole('button', { name: /Order discount in .*switch/ }).click();
  await page.getByRole('textbox', { name: 'Order discount percent' }).fill('10');
  // A walk-in: the name goes on the receipt without creating a customer profile.
  await page.getByRole('combobox', { name: 'Customer' }).fill('Dara');
  await page.getByRole('option', { name: /Use .Dara. for this sale only/ }).click();
  // 60,000 − 4,000 = 56,000; − 10% = 50,400.
  await expect(page.locator('.sums__total')).toContainText('50,400');
  await page.locator('.cart__foot').getByRole('button', { name: /Charge/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('dialog', { name: 'Sale completed' })).toContainText('Rice week');

  const sales = await (await page.request.get('/api/v1/sales', { headers })).json();
  const sale = await (await page.request.get(`/api/v1/sales/${sales.data[0].id}`, { headers })).json();
  expect({ total: Number(sale.data.total), customer: sale.data.customerName, promo: sale.data.lines[0].promotionName }).toEqual({ total: 50400, customer: 'Dara', promo: 'Rice week' });
  expect(errors).toEqual([]);
});
