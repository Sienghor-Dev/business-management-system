import { expect, test } from '@playwright/test';

/**
 * Restaurant extras (Pro): a 10% service charge on bills and tips, tables laid out on a floor plan, two
 * bills merged into one, and the merged bill paid by two guests splitting it evenly (one by card, one in cash).
 */
test('service charge, floor plan, merge, tip and split evenly', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Mekong Bistro');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sok Dara');
  await page.getByRole('textbox', { name: 'Email' }).fill(`bistro-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  expect((await page.request.post('/api/v1/products', { headers, data: { name: 'Fish amok', sku: `AMOK-${Date.now()}`, sellingPrice: '10000', initialStock: '50' } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pro' } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/tables/bulk', { headers, data: { area: 'Inside', from: 1, to: 4 } })).status()).toBe(201);

  // Service charge 10% on bills, and tips.
  await page.goto('/tables');
  await page.getByRole('tab', { name: 'Service charge & tips' }).click();
  await page.getByLabel('Service charge').fill('10');
  await page.getByRole('switch', { name: /Take tips at the till/ }).check({ force: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Service charge and tips saved')).toBeVisible();

  // Lay tables 1 and 2 out on the floor plan.
  await page.getByRole('tab', { name: 'Floor plan' }).click();
  await page.locator('.fp__chip', { hasText: '1' }).click();
  await page.locator('.fp__chip', { hasText: '2' }).click();
  await expect(page.locator('.fp__table')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save floor plan' }).click();
  await expect(page.getByText('Floor plan saved')).toBeVisible();

  // At the till, table 1 sits on the floor plan. Two amok: 20,000 + 2,000 service charge.
  await page.goto('/pos');
  await page.getByRole('tab', { name: 'Tables' }).click();
  await page.locator('.tp__floor').getByRole('button', { name: 'Table 1, free' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Table 1');
  await page.locator('.tile', { hasText: 'Fish amok' }).click();
  await page.locator('.tile', { hasText: 'Fish amok' }).click();
  await expect(page.locator('.bill-head__state')).toHaveText('Saved');
  await expect(page.locator('.sums')).toContainText('Service charge 10%');
  await expect(page.locator('.cart__foot').getByRole('button', { name: /^Charge 22,000/ })).toBeVisible();

  // A second party at table 2 joins them: merge table 2 into table 1.
  await page.getByRole('button', { name: 'Close bill (it stays open)' }).click();
  await page.locator('.tp__floor').getByRole('button', { name: 'Table 2, free' }).click();
  await expect(page.locator('.cart__head h2')).toHaveText('Table 2');
  await page.locator('.tile', { hasText: 'Fish amok' }).click();
  await expect(page.locator('.bill-head__state')).toHaveText('Saved');
  await page.getByRole('button', { name: 'Merge with another bill' }).click();
  const merge = page.getByRole('dialog', { name: 'Merge Table 2' });
  await merge.getByRole('radio', { name: /Table 1/ }).click();
  await merge.getByRole('button', { name: 'Merge' }).click();
  await expect(page.getByText('Table 2 merged into Table 1')).toBeVisible();
  await expect(page.locator('.cart__head h2')).toHaveText('Table 1');
  await expect(page.getByLabel('Quantity of Fish amok')).toHaveValue('3');

  // 33,000 with a 3,000 tip, split between two guests: 18,000 each.
  await page.locator('.cart__foot').getByRole('button', { name: /^Charge 33,000/ }).click();
  const pay = page.getByRole('dialog', { name: 'Take payment' });
  await pay.getByLabel('Tip').fill('3000');
  await expect(pay).toContainText('Amount due 36,000');
  await pay.getByRole('button', { name: 'Split evenly' }).click();
  const guest1 = page.getByRole('dialog', { name: 'Guest 1 of 2' });
  await expect(guest1).toContainText('Share 18,000');
  await guest1.getByRole('radio', { name: 'Card' }).click();
  await guest1.getByRole('button', { name: 'Next guest' }).click();
  const guest2 = page.getByRole('dialog', { name: 'Guest 2 of 2' });
  await expect(guest2).toContainText(/18,000 ៛ paid by 1 guest/);
  await guest2.getByLabel('Cash received (KHR)').fill('20000');
  await expect(guest2.locator('.change')).toContainText('2,000');
  await guest2.getByRole('button', { name: 'Complete sale' }).click();
  const done = page.getByRole('dialog', { name: 'Sale completed' });
  await expect(done).toContainText('Service charge');
  await expect(done).toContainText('Tip');
  await expect(done).toContainText('Paid with tip');
  await done.getByRole('button', { name: 'New sale' }).click();

  // Both tables are free again.
  await page.getByRole('tab', { name: 'Tables' }).click();
  await expect(page.locator('.tp__floor').getByRole('button', { name: 'Table 1, free' })).toBeVisible();
  await expect(page.locator('.tp__floor').getByRole('button', { name: 'Table 2, free' })).toBeVisible();
  expect(errors).toEqual([]);
});
