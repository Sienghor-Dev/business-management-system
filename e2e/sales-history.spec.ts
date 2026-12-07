import { expect, test } from '@playwright/test';

/** Sales history can be narrowed to the sales of one product, from the filters or from the product's page. */
test('sales history filters by product', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Filter Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Lim Sophea');
  await page.getByRole('textbox', { name: 'Email' }).fill(`filter-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const create = async (name: string, sku: string) =>
    (await (await page.request.post('/api/v1/products', { headers, data: { name, sku: `${sku}-${Date.now()}`, sellingPrice: '1000', initialStock: '50' } })).json()).data;
  const noodles = await create('Cup noodles', 'NDL');
  const water = await create('Mineral water', 'WTR');
  const sell = async (lines: { productId: string; quantity: string }[], amount: string) =>
    expect((await page.request.post('/api/v1/sales', { headers, data: { lines, payments: [{ method: 'cash', amount }] } })).status()).toBe(201);
  await sell([{ productId: noodles.id, quantity: '2' }], '2000');
  await sell([{ productId: water.id, quantity: '1' }], '1000');
  await sell([{ productId: water.id, quantity: '1' }, { productId: noodles.id, quantity: '3' }], '4000');

  await page.goto('/sales');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await page.getByPlaceholder('Filter by product').fill('noodles');
  await page.getByRole('option', { name: /Cup noodles/ }).click();

  await expect(page).toHaveURL(new RegExp(`productId=${noodles.id}`));
  await expect(page.getByRole('button', { name: 'Remove product filter Cup noodles' })).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('3 × Cup noodles');
  await expect(rows.nth(1)).toContainText('2 × Cup noodles');

  await page.getByRole('button', { name: 'Remove product filter Cup noodles' }).click();
  await expect(rows).toHaveCount(3);
  await expect(page).not.toHaveURL(/productId=/);

  // From the product's page.
  await page.goto(`/products/${water.id}`);
  // The page's own Sales button, not the sidebar's Sales link.
  await page.getByRole('main').getByRole('link', { name: 'Sales', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/sales\\?productId=${water.id}`));
  await expect(page.getByRole('button', { name: 'Remove product filter Mineral water' })).toBeVisible();
  await expect(rows).toHaveCount(2);
  expect(errors).toEqual([]);
});
