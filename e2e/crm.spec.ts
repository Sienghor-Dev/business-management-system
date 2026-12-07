import { expect, test } from '@playwright/test';

/**
 * CRM: a customer added at the till earns points on one sale and spends them on the next;
 * their profile shows both purchases and the points history.
 */
test('customer profiles and loyalty points', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Loyal Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`crm-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  expect((await page.request.post('/api/v1/products', { headers, data: { name: 'Iced coffee', sku: `ICE-${Date.now()}`, sellingPrice: '5000', initialStock: '50' } })).status()).toBe(201);

  // Free plan: Customers is there, loyalty is offered as an add-on.
  await page.goto('/customers');
  await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible();
  await expect(page.getByText('Bring regulars back with loyalty points')).toBeVisible();

  // Start the CRM & Loyalty trial and set the rules: 1,000 ៛ spent = 1 point, 1 point = 100 ៛.
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'crm' } })).status()).toBe(201);
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Loyalty rules' }).click();
  const rules = page.getByRole('dialog', { name: 'Loyalty rules' });
  await rules.getByText('Loyalty points are on').click();
  await rules.getByLabel('Spend to earn 1 point').fill('1000');
  await rules.getByLabel('1 point is worth').fill('100');
  await expect(rules).toContainText('10% back');
  await rules.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('Loyalty rules saved')).toBeVisible();

  // Sale 1: add the customer at the till by phone; they earn 5 points.
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Iced coffee' });
  await tile.click();
  await page.getByRole('combobox', { name: 'Customer' }).fill('012 555 777');
  await page.getByRole('option', { name: /Add .* as a new customer/ }).click();
  const quick = page.getByRole('dialog', { name: 'New customer' });
  await expect(quick.getByLabel('Phone')).toHaveValue('012 555 777');
  await quick.getByLabel('Name').fill('Sok Dara');
  await quick.getByRole('button', { name: 'Add customer' }).click();
  await expect(page.locator('.cp__picked')).toContainText('Sok Dara');
  await expect(page.getByText('Earns 5 points')).toBeVisible();
  await page.locator('.cart__foot').getByRole('button', { name: /Charge 5,000/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('dialog', { name: 'Sale completed' })).toContainText('You earned 5 points');
  await page.getByRole('button', { name: 'New sale' }).click();

  // Sale 2: find them by name and spend the 5 points (500 ៛ off).
  await tile.click();
  await page.getByRole('combobox', { name: 'Customer' }).fill('Sok');
  await page.getByRole('option', { name: /Sok Dara/ }).click();
  await page.getByText('Use points (5)').click();
  await expect(page.locator('.sums')).toContainText('Points (5)');
  await expect(page.locator('.sums__total')).toContainText('4,500');
  await page.locator('.cart__foot').getByRole('button', { name: /Charge 4,500/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('dialog', { name: 'Sale completed' })).toContainText('Points used (5)');
  await page.getByRole('button', { name: 'New sale' }).click();

  // The profile: two visits, the points they have now and how they got there.
  await page.goto('/customers');
  await page.getByRole('row', { name: /Sok Dara/ }).click();
  await expect(page.getByRole('heading', { name: 'Sok Dara' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Points' }).click();
  // Newest first: sale 2 earned 4 (on 4,500 paid) after using 5; sale 1 earned 5.
  const history = page.locator('tbody tr');
  await expect(history).toHaveCount(3);
  await expect(history.nth(0)).toContainText('Earned');
  await expect(history.nth(0)).toContainText('+4');
  await expect(history.nth(1)).toContainText('Used');
  await expect(history.nth(1)).toContainText('-5');
  await expect(history.nth(2)).toContainText('+5');
  expect(errors).toEqual([]);
});
