import { expect, test } from '@playwright/test';

/** Settings → Base currency → Change: KHR to USD before trading, converting an existing price at 1 USD = 4,100 KHR. */
test('change base currency before trading, converting prices at the given rate', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Currency Switch Cafe');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Bopha Lim');
  await page.getByRole('textbox', { name: 'Email' }).fill(`ccy-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const created = await page.request.post('/api/v1/products', { headers, data: { name: 'Iced latte', sku: `IL-${Date.now()}`, sellingPrice: '41000' } });
  expect(created.status()).toBe(201);
  const productId = (await created.json()).data.id as string;

  await page.goto('/settings');
  await expect(page.getByRole('textbox', { name: 'Base currency' })).toHaveValue('KHR');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('combobox', { name: 'New base currency' }).selectOption('USD');
  await expect(page.getByText('Will convert: 1 product price.')).toBeVisible();
  await page.getByRole('textbox', { name: /Exchange rate: 1 USD =/ }).fill('4100');
  await page.getByRole('button', { name: 'Change to USD' }).click();
  await expect(page.getByText('Base currency is now USD')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Base currency' })).toHaveValue('USD');

  const product = await (await page.request.get(`/api/v1/products/${productId}`, { headers })).json();
  expect({ price: Number(product.data.sellingPrice), currency: product.data.currency }).toEqual({ price: 10, currency: 'USD' });
  expect(errors).toEqual([]);
});
