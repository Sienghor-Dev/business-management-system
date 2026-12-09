import { expect, test, type Route } from '@playwright/test';

/**
 * Customer groups (Pro) end to end, and the Telegram screens (Pro). The Worker would call the real Telegram, so
 * here the browser's /telegram and /customer-messages calls are answered by the test; the API tests
 * (apps/api/test/crm-groups-telegram.test.ts) cover the server side with a fake Telegram.
 */
test('customer groups and Telegram messages', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Group Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`groups-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const ids: Record<string, string> = {};
  for (const [name, phone] of [['Dara', '012 111 111'], ['Sophea', '012 222 222'], ['Vanna', '012 333 333']]) {
    const r = await page.request.post('/api/v1/customers', { headers, data: { name, phone } });
    expect(r.status()).toBe(201);
    ids[name] = (await r.json()).data.id;
  }

  // Free: no groups yet. Pro: make a group.
  await page.goto('/customers');
  await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Groups' })).toHaveCount(0);
  expect((await page.request.post('/api/v1/subscription/trials', { headers, data: { planCode: 'pro' } })).status()).toBe(201);
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Groups' }).click();
  const drawer = page.getByRole('dialog', { name: 'Customer groups' });
  await drawer.getByRole('button', { name: 'New group' }).click();
  await drawer.getByLabel('Name').fill('VIP');
  await drawer.getByRole('button', { name: 'Save group' }).click();
  await expect(drawer).toContainText('0 customers');
  await drawer.getByRole('button', { name: 'Close', exact: true }).last().click();

  // Add the customers shown (search: Dara) to it.
  await page.getByRole('searchbox').fill('Dara');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Add this customer to a group' }).click();
  const bulk = page.getByRole('dialog', { name: 'Add to a group' });
  await bulk.getByRole('combobox', { name: 'Group' }).selectOption({ label: 'VIP' });
  await bulk.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('1 customer added')).toBeVisible();

  // And Sophea from her profile.
  await page.goto(`/customers/${ids.Sophea}`);
  await page.getByText('VIP', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'VIP' })).toBeChecked();

  // The list filtered by the group.
  await page.goto('/customers');
  await page.getByRole('combobox', { name: 'Group' }).selectOption({ label: 'VIP (2)' });
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.locator('tbody')).toContainText('Dara');
  await expect(page.locator('tbody')).toContainText('Sophea');

  // Telegram: connect the bot, then send a message in two batches.
  let connected = false;
  const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) });
  const status = () => ({ connected, username: connected ? 'groupmart_bot' : null, joinLink: connected ? 'https://t.me/groupmart_bot?start=join' : null, linkedCount: connected ? 2 : 0 });
  await page.route('**/api/v1/telegram', (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({ token: '123456789:AAHk3x9Q2v_example-token' });
      connected = true;
    }
    return json(route, status());
  });
  const message = { id: 'b1c9d6b4-6a5e-4d4a-9a39-0d8f4c1e2a11', body: 'Weekend offer', audience: { kind: 'all', label: 'Everyone on Telegram' }, status: 'sending', total: 2, sent: 0, failed: 0, createdAt: new Date().toISOString(), finishedAt: null, pending: 2 };
  let batches = 0;
  await page.route('**/api/v1/customer-messages**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/send')) {
      batches++;
      return json(route, batches === 1 ? { ...message, sent: 1, pending: 1, retryAfter: 1 } : { ...message, status: 'sent', sent: 2, pending: 0, retryAfter: null, failures: [] });
    }
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ body: 'Weekend offer: 20% off!', audience: { kind: 'all' } });
      return json(route, message, 201);
    }
    return json(route, batches ? [{ ...message, body: 'Weekend offer: 20% off!', status: 'sent', sent: 2 }] : []);
  });
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Telegram' }).click();
  await expect(page.getByRole('heading', { name: 'Telegram', exact: true })).toBeVisible();
  await page.getByLabel('Bot token').fill('123456789:AAHk3x9Q2v_example-token');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('@groupmart_bot')).toBeVisible();
  await expect(page.getByLabel('Link for customers')).toHaveValue('https://t.me/groupmart_bot?start=join');
  await page.getByRole('combobox', { name: 'To' }).selectOption({ label: 'Everyone who joined (2)' });
  await page.getByLabel('Message').fill('Weekend offer: 20% off!');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Sent to 2 customers')).toBeVisible({ timeout: 10_000 });
  expect(batches).toBe(2);
  await expect(page.locator('tbody')).toContainText('2 / 2');

  // A sale's receipt on Telegram.
  const product = await page.request.post('/api/v1/products', { headers, data: { name: 'Iced coffee', sku: `ICE-${Date.now()}`, sellingPrice: '5000', initialStock: '50' } });
  const sale = await page.request.post('/api/v1/sales', { headers, data: { customerId: ids.Dara, lines: [{ productId: (await product.json()).data.id, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] } });
  expect(sale.status()).toBe(201);
  const saleId = (await sale.json()).data.id;
  await page.route(`**/api/v1/sales/${saleId}/telegram-receipt`, (route) => json(route, { sent: true }));
  await page.goto(`/sales/${saleId}`);
  await page.getByRole('button', { name: 'Send on Telegram' }).click();
  await expect(page.getByText('Receipt sent on Telegram')).toBeVisible();

  expect(errors).toEqual([]);
});
