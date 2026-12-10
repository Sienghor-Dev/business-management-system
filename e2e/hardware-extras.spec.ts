import { expect, test } from '@playwright/test';

/**
 * In-browser devices (Pro): a scale on a (fake) serial port weighs an item sold by kg, a customer screen in a
 * second window shows the cart and the change, the kitchen screen shows the order and bumps it, and labels
 * print with a barcode.
 */
test('scale, customer screen, kitchen screen and labels', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A scale that answers every request with a steady 0.750 kg.
  await context.addInitScript(() => {
    const port = {
      getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
      readable: null as ReadableStream<Uint8Array> | null,
      writable: null as WritableStream<Uint8Array> | null,
      async open() {
        let push: ((s: string) => void) | null = null;
        this.readable = new ReadableStream<Uint8Array>({ start(c) { push = (s) => c.enqueue(new TextEncoder().encode(s)); } });
        this.writable = new WritableStream<Uint8Array>({ write() { setTimeout(() => push?.('US,GS,+  0.700kg\r\nST,GS,+  0.750kg\r\n'), 20); } });
      },
      async close() { this.readable = null; this.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: { requestPort: async () => { localStorage.setItem('e2e.serial', '1'); return port; }, getPorts: async () => (localStorage.getItem('e2e.serial') ? [port] : []) },
    });
  });

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Market Stall');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`devices-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const post = async (url: string, data: unknown) => {
    const r = await page.request.post(`/api/v1${url}`, { headers, data });
    expect(r.status(), url).toBeLessThan(300);
    return (await r.json()).data;
  };
  await post('/subscription/trials', { planCode: 'pro' });
  const units = (await (await page.request.get('/api/v1/units', { headers })).json()).data as { id: string; code: string }[];
  const food = await post('/categories', { name: 'Food' });
  await post('/products', { name: 'Pork belly', sku: 'PORK', barcode: '885000111222', sellingPrice: '20000', initialStock: '50', unitId: units.find((u) => u.code === 'kg')!.id });
  await post('/products', { name: 'Fish amok', sku: 'AMOK', sellingPrice: '12000', initialStock: '20', categoryId: food.id });
  await post('/kitchen-stations', { name: 'Kitchen', categoryIds: [food.id], display: true });
  await page.reload();

  // The scale, on this device.
  await page.goto('/printers');
  await page.getByRole('button', { name: 'Connect a scale' }).click();
  await page.getByRole('button', { name: 'Read the weight' }).click();
  await expect(page.getByRole('status').filter({ hasText: '0.750 kg' })).toBeVisible();

  // The till, with the customer screen in a second window.
  await page.goto('/pos');
  const [screen] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open the customer screen' }).click()]);
  await expect(screen.getByText('Welcome')).toBeVisible();
  await page.locator('.tile', { hasText: 'Pork belly' }).click();
  await expect(page.getByLabel('Quantity of Pork belly')).toHaveValue('0.75');
  await page.locator('.tile', { hasText: 'Fish amok' }).click();
  await expect(screen.getByRole('list', { name: 'Items' })).toContainText('Pork belly');
  await expect(screen.getByRole('status')).toContainText('27,000');
  await page.locator('.cart__foot').getByRole('button', { name: 'Charge 27,000' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('dialog', { name: 'Sale completed' })).toBeVisible();
  await expect(screen.getByText('Thank you!')).toBeVisible();
  await page.getByRole('dialog', { name: 'Sale completed' }).getByRole('button', { name: 'New sale' }).click();
  await screen.close();

  // The kitchen screen shows the fish, not the pork (no station makes it), and bumps it.
  await page.goto('/kitchen');
  const card = page.locator('.card', { hasText: 'Fish amok' });
  await expect(card).toBeVisible();
  await expect(page.locator('.card')).toHaveCount(1);
  await card.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('All caught up')).toBeVisible();
  await page.getByRole('button', { name: 'Done (1)' }).click();
  await page.getByRole('button', { name: 'Bring back' }).click();
  await expect(page.locator('.card', { hasText: 'Fish amok' })).toBeVisible();
  // A bump bar's "1" key bumps the first order.
  await page.keyboard.press('1');
  await expect(page.getByText('All caught up')).toBeVisible();

  // Labels with a barcode.
  await page.goto('/labels');
  await page.getByRole('searchbox', { name: 'Find a product' }).or(page.getByRole('textbox', { name: 'Find a product' })).fill('Pork');
  await page.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('button', { name: 'More labels of Pork belly' }).click();
  const [labels] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Print 2 labels' }).click()]);
  await expect(labels.locator('.label')).toHaveCount(2);
  await expect(labels.locator('.label').first()).toContainText('Pork belly');
  await expect(labels.locator('.label svg')).toHaveCount(2);
  await expect(labels.locator('.code').first()).toHaveText('885000111222');

  expect(errors).toEqual([]);
});
