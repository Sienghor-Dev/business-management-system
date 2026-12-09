import { expect, test } from '@playwright/test';

/**
 * Recipes and ingredients (Pro): give a latte a recipe from its page, sell one at the till (ingredients are not
 * offered there), and see the ingredients taken off stock and listed on the sale.
 */
test('recipes use up ingredients', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Bean Corner');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sok Dara');
  await page.getByRole('textbox', { name: 'Email' }).fill(`recipes-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pro' } })).status()).toBe(201);
  const make = async (data: object) => (await (await page.request.post('/api/v1/products', { headers, data })).json()).data;
  const milk = await make({ name: 'Fresh milk', sku: `MILK-${Date.now()}`, sellingPrice: '0', forSale: false });
  const beans = await make({ name: 'Coffee beans', sku: `BEANS-${Date.now()}`, sellingPrice: '0', forSale: false });
  const latte = await make({ name: 'Hot latte', sku: `LATTE-${Date.now()}`, sellingPrice: '9000' });
  expect((await page.request.post('/api/v1/stock/operations', { headers, data: { type: 'opening', reason: 'Opening', lines: [{ productId: milk.id, quantity: '10', unitCost: '4000' }, { productId: beans.id, quantity: '1000', unitCost: '20' }] } })).status()).toBe(201);

  // The recipe, from the latte's page.
  await page.goto(`/products/${latte.id}`);
  const card = page.locator('.ui-card', { has: page.getByRole('heading', { name: 'Recipe' }) });
  await card.getByRole('button', { name: 'Add' }).click();
  await card.getByLabel('Ingredient 1', { exact: true }).selectOption({ label: 'Fresh milk' });
  await card.getByLabel('Ingredient 1 quantity').fill('0.2');
  await card.getByRole('button', { name: 'Add ingredient' }).click();
  await card.getByLabel('Ingredient 2', { exact: true }).selectOption({ label: 'Coffee beans' });
  await card.getByLabel('Ingredient 2 quantity').fill('18');
  await card.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog', { name: 'Count ingredients instead?' }).getByRole('button', { name: 'Save recipe' }).click();
  await expect(page.getByText('Recipe saved')).toBeVisible();
  // 0.2 × 4,000 + 18 × 20 = 1,160.
  await expect(card).toContainText('Cost of one');
  await expect(card).toContainText('1,160');
  await expect(page.getByText('Made from its recipe')).toBeVisible();

  // At the till the ingredients are not for sale.
  await page.goto('/pos');
  await expect(page.locator('.tile', { hasText: 'Hot latte' })).toBeVisible();
  await expect(page.locator('.tile', { hasText: 'Fresh milk' })).toHaveCount(0);
  await page.locator('.tile', { hasText: 'Hot latte' }).click();
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 9,000' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await page.getByRole('dialog', { name: 'Sale completed' }).getByRole('button', { name: 'New sale' }).click();

  const milkNow = (await (await page.request.get(`/api/v1/products/${milk.id}`, { headers })).json()).data;
  expect(Number(milkNow.balances[0].quantity)).toBeCloseTo(9.8, 6);
  const sale = (await (await page.request.get('/api/v1/sales?pageSize=1', { headers })).json()).data[0];
  await page.goto(`/sales/${sale.id}`);
  await expect(page.getByText('Used 18 Coffee beans, 0.2 Fresh milk')).toBeVisible();

  expect(errors).toEqual([]);
});
