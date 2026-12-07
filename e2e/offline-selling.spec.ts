import { expect, test } from '@playwright/test';

/**
 * Offline selling (Advanced POS): the till keeps selling without internet from the catalogue saved on the
 * device; the sales are sent when the connection returns and appear in Sales history marked Offline. A price
 * that changed meanwhile is kept as charged and flagged for a manager in Offline review.
 * (Reloading while offline needs the service worker of a production build: checked by hand.)
 */
test('sells offline and syncs when the connection returns', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Offline Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`offline-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const created = await page.request.post('/api/v1/products', { headers, data: { name: 'Iced coffee', sku: `ICE-${Date.now()}`, sellingPrice: '5000', initialStock: '50' } });
  expect(created.status()).toBe(201);
  const coffee = (await created.json()).data;

  // Without the add-on the review page is not in the menu.
  await expect(page.getByRole('link', { name: 'Offline review' })).toHaveCount(0);
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pos_advanced' } })).status()).toBe(201);

  // Opening the till saves the catalogue on this device.
  const saved = page.waitForResponse((r) => r.url().includes('/api/v1/sales/offline-snapshot') && r.ok());
  await page.goto('/pos');
  await saved;
  await expect(page.locator('.tile', { hasText: 'Iced coffee' })).toBeVisible();

  // The connection drops.
  await context.setOffline(true);
  await expect(page.locator('.offline-pill')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'selling from the catalogue saved' })).toBeVisible();
  // Meanwhile, the price changes on the server (another device is still online).
  expect((await page.request.patch(`/api/v1/products/${coffee.id}`, { headers, data: { sellingPrice: '6000' } })).status()).toBe(200);

  const tile = page.locator('.tile', { hasText: 'Iced coffee' });
  for (const qty of [1, 2]) {
    for (let i = 0; i < qty; i++) await tile.click();
    await page.locator('.cart__foot').getByRole('button', { name: `Charge ${(5000 * qty).toLocaleString('en-US')}` }).click();
    // Pay later is not offered offline.
    await expect(page.getByRole('button', { name: 'Pay later' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Complete sale' }).click();
    const receipt = page.getByRole('dialog', { name: 'Sale saved offline' });
    await expect(receipt).toContainText('Offline receipt OFF-');
    await expect(receipt).toContainText('The sale number is given when the till reconnects');
    await receipt.getByRole('button', { name: 'New sale' }).click();
  }
  await expect(page.getByRole('status').filter({ hasText: '2 waiting' })).toBeVisible();
  // The saved stock figure counts the sales waiting on the device.
  await expect(tile).toContainText('47');

  // Back online: the waiting sales are sent.
  await context.setOffline(false);
  await expect(page.getByText('Offline sales sent')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.offline-pill')).toHaveCount(0);

  await page.goto('/sales');
  const rows = page.locator('tbody tr', { hasText: 'Offline' });
  await expect(rows).toHaveCount(2);
  await expect(page.locator('tbody')).toContainText('10,000');

  // The changed price was kept as charged and flagged for a manager.
  await page.getByRole('link', { name: 'Offline review' }).click();
  await expect(page.getByRole('heading', { name: 'Offline review' })).toBeVisible();
  const flagged = page.locator('tbody tr', { hasText: 'Price changed while offline' });
  await expect(flagged).toHaveCount(2);
  await flagged.first().getByRole('button', { name: 'Checked' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as checked' }).click();
  await expect(page.getByText('Marked as checked')).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: 'Price changed while offline' })).toHaveCount(1);

  expect(errors).toEqual([]);
});
