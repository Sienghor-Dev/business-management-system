import { expect, test } from '@playwright/test';

/** B4 through the real UI: a riel shop lists an imported item at $2.50 and sells it for 10,250 ៛ at 4,100. */
test('a riel shop sells a dollar-priced item at the day’s rate', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Import Corner');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Vanna');
  await page.getByRole('textbox', { name: 'Email' }).fill(`b4-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
  expect((await page.request.post('/api/v1/exchange-rates', { headers, data: { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4100', rateDate: today } })).status()).toBe(201);

  // Create the product priced in dollars through the form.
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'New product' });
  await drawer.getByRole('textbox', { name: 'Name', exact: true }).fill('Swiss chocolate');
  await drawer.getByRole('textbox', { name: 'SKU' }).fill(`CH-${Date.now()}`);
  await drawer.getByRole('combobox', { name: 'Price in' }).selectOption({ label: 'USD — US Dollar' });
  await drawer.getByRole('textbox', { name: 'Selling price' }).fill('2.50');
  await drawer.getByRole('textbox', { name: 'Initial stock' }).fill('10');
  await page.getByRole('button', { name: 'Create product' }).click();
  // Saving opens the new product's page.
  await expect(page.getByRole('heading', { name: 'Swiss chocolate', level: 1 })).toBeVisible();
  await expect(page.locator('.metrics')).toContainText('$2.50');

  // Sell 2 at the till: 2 × 10,250 ៛.
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Swiss chocolate' });
  await expect(tile).toContainText('≈ 10,250');
  await tile.click();
  await tile.click();
  await expect(page.locator('.line', { hasText: 'Swiss chocolate' })).toContainText('$2.50');
  await expect(page.locator('.sums__total')).toContainText('20,500');
  await page.locator('.cart__foot').getByRole('button', { name: /Charge/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  const receipt = page.getByRole('dialog', { name: 'Sale completed' });
  await expect(receipt).toContainText('2 × 10,250');
  await expect(receipt).toContainText('($2.50)');
  expect(errors).toEqual([]);
});
