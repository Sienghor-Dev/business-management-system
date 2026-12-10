import { expect, test } from '@playwright/test';

/**
 * Tables and open bills (Advanced POS): set up tables, open a bill on a table, add to it from a second
 * device (the first is told its copy is out of date), move it, pay part of it by item, then the rest.
 * A counter sale kept under a name is cancelled with a reason, which managers see.
 */
test('tables and open bills', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Corner Café');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`tables-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  for (const [name, price] of [['Latte', '8000'], ['Croissant', '5000']]) {
    expect((await page.request.post('/api/v1/products', { headers, data: { name, sku: `${name.slice(0, 3).toUpperCase()}-${Date.now()}`, sellingPrice: price, initialStock: '50' } })).status()).toBe(201);
  }
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pro' } })).status()).toBe(201);

  // Set up tables 1 to 6 inside.
  await page.goto('/tables');
  await page.getByRole('button', { name: 'Add tables' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add tables' });
  await add.getByLabel('Area').fill('Inside');
  await add.getByLabel('To').fill('6');
  await add.getByRole('button', { name: 'Add tables' }).click();
  await expect(page.getByText('6 tables added')).toBeVisible();

  // Open a bill on table 2 and order.
  await page.goto('/pos');
  await page.getByRole('tab', { name: 'Tables' }).click();
  await page.getByRole('button', { name: 'Table 2, free' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Table 2');
  await page.locator('.tile', { hasText: 'Latte' }).click();
  await page.locator('.tile', { hasText: 'Latte' }).click();
  await page.locator('.tile', { hasText: 'Croissant' }).click();
  await expect(page.locator('.bill-head__state')).toHaveText('Saved');

  // A second device sees the bill and adds a croissant.
  const other = await context.newPage();
  await other.goto('/pos');
  await other.getByRole('tab', { name: 'Tables' }).click();
  await expect(other.getByRole('button', { name: /^Table 2, 21,000/ })).toBeVisible();
  await other.getByRole('button', { name: /^Table 2,/ }).click();
  await other.locator('.tile', { hasText: 'Croissant' }).click();
  await expect(other.locator('.bill-head__state')).toHaveText('Saved');
  await other.close();

  // The first device's copy is out of date: its next change is put on top of the bill as it is now.
  await page.locator('.tile', { hasText: 'Latte' }).click();
  await expect(page.getByText('Bill updated on another device')).toBeVisible();
  await expect(page.getByLabel('Quantity of Croissant')).toHaveValue('2');
  await expect(page.getByLabel('Quantity of Latte')).toHaveValue('3');
  await expect(page.locator('.bill-head__state')).toHaveText('Saved');
  // Back to two lattes for the rest of the story.
  await page.getByRole('button', { name: 'Decrease Latte' }).click();
  await expect(page.getByLabel('Quantity of Latte')).toHaveValue('2');
  await expect(page.locator('.bill-head__state')).toHaveText('Saved');

  // The party moves to table 5.
  await page.getByRole('button', { name: 'Move bill' }).click();
  const move = page.getByRole('dialog', { name: 'Move Table 2' });
  await move.getByLabel('Table').selectOption({ label: '5 · Inside' });
  await move.getByRole('button', { name: 'Move' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Table 5');

  // One person pays for a croissant.
  await page.getByRole('button', { name: 'Pay part' }).click();
  const part = page.getByRole('dialog', { name: 'Pay part of Table 5' });
  await part.getByRole('button', { name: 'Pay one more Croissant' }).click();
  await part.getByRole('button', { name: 'Pay for 1 item' }).click();
  const pay = page.getByRole('dialog', { name: 'Take payment' });
  await expect(pay).toContainText('Amount due 5,000');
  await pay.getByRole('button', { name: 'Complete sale' }).click();
  const done = page.getByRole('dialog', { name: 'Sale completed' });
  await expect(done).toContainText('Table 5');
  await done.getByRole('button', { name: 'New sale' }).click();
  // The rest stays on the bill.
  await expect(page.locator('.cart__head h2')).toHaveText('Table 5');
  await expect(page.getByLabel('Quantity of Croissant')).toHaveValue('1');
  await expect(page.locator('.bill-head__state')).toContainText('5,000 ៛ paid');

  // Then the rest: 2 lattes and a croissant.
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 21,000' }).click();
  await page.getByRole('dialog', { name: 'Take payment' }).getByRole('button', { name: 'Complete sale' }).click();
  await page.getByRole('dialog', { name: 'Sale completed' }).getByRole('button', { name: 'New sale' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Current sale');
  await page.getByRole('tab', { name: 'Tables' }).click();
  await expect(page.getByRole('button', { name: 'Table 5, free' })).toBeVisible();

  // A counter order kept under a name, then cancelled.
  await page.getByRole('tab', { name: 'Products' }).click();
  await page.locator('.tile', { hasText: 'Croissant' }).click();
  await page.getByRole('button', { name: 'Keep as open bill' }).click();
  const keep = page.getByRole('dialog', { name: 'Keep as an open bill' });
  await keep.getByLabel('Name').fill('Dara');
  await keep.getByRole('button', { name: 'Open bill' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Dara');
  await page.getByRole('button', { name: 'Cancel bill' }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancel Dara?' });
  await cancel.getByLabel('Reason').fill('Customer left');
  await cancel.getByRole('button', { name: 'Cancel bill' }).click();
  await expect(page.getByText('Dara cancelled')).toBeVisible();

  await page.goto('/tables');
  await page.getByRole('tab', { name: 'Cancelled bills' }).click();
  await expect(page.locator('.cb')).toContainText('Dara');
  await expect(page.locator('.cb')).toContainText('1 × Croissant');
  await expect(page.locator('.cb')).toContainText('Customer left');

  expect(errors).toEqual([]);
});
