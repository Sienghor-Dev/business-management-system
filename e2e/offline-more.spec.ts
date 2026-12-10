import { expect, test } from '@playwright/test';

/**
 * More offline (Pro): without internet the till adds a new customer and sells to them on credit, voids a sale
 * still waiting on the device, and refunds a sale already recorded. Everything is sent when the connection
 * returns: the customer is added, the voided sale arrives voided, the refund is recorded once.
 */
test('new customer, pay later, void and refund while offline', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Offline Noodles');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Kim Sreyneang');
  await page.getByRole('textbox', { name: 'Email' }).fill(`offline-more-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pro' } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/products', { headers, data: { name: 'Beef noodles', sku: `BN-${Date.now()}`, sellingPrice: '8000', initialStock: '50' } })).status()).toBe(201);

  // One sale online first: it can be refunded later while offline.
  const saved = page.waitForResponse((r) => r.url().includes('/api/v1/sales/offline-snapshot') && r.ok());
  await page.goto('/pos');
  await saved;
  const tile = page.locator('.tile', { hasText: 'Beef noodles' });
  await tile.click();
  await tile.click();
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 16,000' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  const done = page.getByRole('dialog', { name: 'Sale completed' });
  await done.getByRole('button', { name: 'New sale' }).click();
  const saleNo: string = (await (await page.request.get('/api/v1/sales?pageSize=1', { headers })).json()).data[0].saleNo;

  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'selling from the catalogue saved' })).toBeVisible();

  // A new customer, added on the device, buys on credit.
  await tile.click();
  await page.getByRole('combobox', { name: 'Customer' }).fill('Dara Offline');
  await page.getByRole('option', { name: /Add/ }).click();
  const add = page.getByRole('dialog', { name: 'New customer' });
  await expect(add).toContainText('when the connection returns');
  await add.getByRole('textbox', { name: 'Phone' }).fill('012 777 888');
  await add.getByRole('button', { name: /Save|Add/ }).click();
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 8,000' }).click();
  await page.getByRole('radio', { name: 'Pay later' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await page.getByRole('dialog', { name: 'Sale saved offline' }).getByRole('button', { name: 'New sale' }).click();

  // A second offline sale, voided before it is sent.
  await tile.click();
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 8,000' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await page.getByRole('dialog', { name: 'Sale saved offline' }).getByRole('button', { name: 'New sale' }).click();

  await page.getByRole('button', { name: 'Sales on this device' }).click();
  const device = page.getByRole('dialog', { name: 'Sales on this device' });
  await device.locator('li', { hasText: 'OFF-' }).last().getByRole('button', { name: 'Void' }).click();
  await page.getByRole('dialog', { name: /Void OFF-/ }).getByRole('textbox').fill('Customer left');
  await page.getByRole('button', { name: 'Void sale' }).click();
  await expect(device.locator('li', { hasText: 'OFF-' }).last()).toContainText('Voided');

  // A refund of one bowl from the sale made online.
  await device.locator('li', { hasText: saleNo }).getByRole('button', { name: 'Refund' }).click();
  const refund = page.getByRole('dialog', { name: 'Refund items' });
  await refund.getByLabel(/Refund quantity/).fill('1');
  await refund.getByRole('textbox', { name: 'Reason' }).fill('Too salty');
  await refund.getByRole('button', { name: 'Refund' }).click();
  await device.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.getByRole('status').filter({ hasText: '3 waiting' })).toBeVisible();

  // Back online: all of it is sent.
  await context.setOffline(false);
  await expect(page.getByText('Offline sales sent')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Waiting to send' })).toHaveCount(0, { timeout: 30_000 });

  const customers = await (await page.request.get('/api/v1/customers?search=Dara', { headers })).json();
  expect(customers.data).toHaveLength(1);
  const sales = await (await page.request.get('/api/v1/sales?pageSize=10', { headers })).json();
  const statuses = sales.data.map((s: { status: string }) => s.status).sort();
  expect(statuses).toEqual(['completed', 'completed', 'voided']);
  const credit = sales.data.find((s: { customerName: string | null }) => s.customerName === 'Dara Offline');
  expect(Number(credit.balanceDue)).toBe(8000);
  const first = sales.data.find((s: { saleNo: string }) => s.saleNo === saleNo);
  expect(Number(first.refundedTotal)).toBe(8000);

  expect(errors).toEqual([]);
});
