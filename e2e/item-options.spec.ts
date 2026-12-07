import { expect, test } from '@playwright/test';

/**
 * Item options (Advanced POS): set up Size and Toppings, offer them on drinks, sell a Large with two
 * toppings and a note, and a Medium without (two lines); the receipt and the options report show them.
 */
test('item options at the till', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Bubble Bar');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`options-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const drinks = (await (await page.request.post('/api/v1/categories', { headers, data: { name: 'Drinks' } })).json()).data;
  expect((await page.request.post('/api/v1/products', { headers, data: { name: 'Milk tea', sku: `TEA-${Date.now()}`, sellingPrice: '6000', initialStock: '50', categoryId: drinks.id } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pos_advanced' } })).status()).toBe(201);

  // Set up the Size group: exactly one, Medium by default.
  await page.goto('/item-options');
  await page.getByRole('button', { name: 'New option group' }).first().click();
  const form = page.getByRole('dialog', { name: 'New option group' });
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Size');
  await form.getByLabel('Option 1 name').fill('Medium');
  await form.locator('label[aria-label="Option 1 chosen by default"]').click();
  await form.getByLabel('Option 2 name').fill('Large');
  await form.getByLabel('Option 2 price change').fill('2000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Options saved')).toBeVisible();

  // Toppings: up to 2.
  await page.getByRole('button', { name: 'New option group' }).first().click();
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Toppings');
  await form.getByLabel('The customer chooses').selectOption({ label: 'Several' });
  await form.getByLabel('At most').fill('2');
  await form.getByLabel('Option 1 name').fill('Pearls');
  await form.getByLabel('Option 1 price change').fill('1500');
  await form.getByLabel('Option 2 name').fill('Jelly');
  await form.getByLabel('Option 2 price change').fill('1000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Toppings' })).toBeVisible();

  // Offer both on every drink.
  for (const g of ['Size', 'Toppings']) {
    await page.locator('.ui-card', { has: page.getByRole('heading', { name: g }) }).getByRole('button', { name: 'Add to category' }).click();
    const dlg = page.getByRole('dialog', { name: `Add ${g} to a category` });
    await dlg.getByLabel('Category').selectOption({ label: 'Drinks' });
    const attached = page.waitForResponse((r) => r.url().includes('/attach'));
    await dlg.getByRole('button', { name: 'Add' }).click();
    expect(await (await attached).json()).toEqual({ data: { added: 1 } });
  }

  // At the till: Large + Pearls + Jelly, "less ice". The options load slowly here: a tap before they
  // arrive still opens the picker instead of adding the item without its choices.
  await page.route('**/api/v1/option-groups/till', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Milk tea' });
  await tile.click();
  const picker = page.getByRole('dialog', { name: 'Milk tea' });
  await expect(picker.getByRole('radio', { name: /Medium/ })).toHaveAttribute('aria-checked', 'true');
  await picker.getByRole('radio', { name: /Large/ }).click();
  await picker.getByRole('checkbox', { name: /Pearls/ }).click();
  await picker.getByRole('checkbox', { name: /Jelly/ }).click();
  await picker.getByLabel('Note for this item').fill('Less ice');
  await expect(picker).toContainText('10,500');
  await picker.getByRole('button', { name: 'Add to sale' }).click();
  // A plain Medium is a second line.
  await tile.click();
  await picker.getByRole('button', { name: 'Add to sale' }).click();
  await expect(page.locator('.line')).toHaveCount(2);
  await expect(page.locator('.line').first()).toContainText('Large · Pearls · Jelly');
  await expect(page.locator('.line').first()).toContainText('Less ice');

  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 16,500' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  const done = page.getByRole('dialog', { name: 'Sale completed' });
  await expect(done).toContainText('Large +2,000');
  await expect(done).toContainText('Less ice');
  await done.getByRole('button', { name: 'New sale' }).click();

  // The options report.
  await page.goto('/reports');
  await page.getByRole('tab', { name: 'Options sold' }).click();
  const large = page.locator('tbody tr', { hasText: 'Large' });
  await expect(large).toContainText('2,000');
  await expect(page.locator('tbody tr', { hasText: 'Medium' })).toBeVisible();

  expect(errors).toEqual([]);
});
