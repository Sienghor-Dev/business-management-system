import { expect, test, type Page } from '@playwright/test';

/**
 * Printers and cash drawer (Advanced POS), with a fake USB receipt printer that records what it is sent:
 * connect it, print a test page, print every receipt (the drawer opens on cash), open the drawer without a
 * sale (with a reason), and print kitchen tickets for the station this till serves.
 */
const CUT = [0x1d, 0x56, 0x42, 0x00];
const DRAWER = [0x1b, 0x70, 0x00, 0x19, 0xfa];
const RASTER = [0x1d, 0x76, 0x30, 0x00];
const count = (bytes: number[], seq: number[]) => {
  let n = 0;
  for (let i = 0; i <= bytes.length - seq.length; i++) if (seq.every((b, j) => bytes[i + j] === b)) n++;
  return n;
};
const printed = async (page: Page) => {
  const bytes = await page.evaluate(() => (window as unknown as { __printerBytes: number[] }).__printerBytes);
  return { jobs: count(bytes, CUT), drawer: count(bytes, DRAWER), pictures: count(bytes, RASTER) };
};

test('printers and cash drawer', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A USB receipt printer: the browser "remembers" it once chosen (as Chrome does).
  await context.addInitScript(() => {
    const bytes: number[] = [];
    (window as unknown as { __printerBytes: number[] }).__printerBytes = bytes;
    const config = { interfaces: [{ interfaceNumber: 0, alternate: { interfaceClass: 7, endpoints: [{ endpointNumber: 1, direction: 'out', type: 'bulk' }] } }] };
    const device = {
      vendorId: 0x0416, productId: 0x5011, serialNumber: 'E2E', manufacturerName: 'Test', productName: 'Receipt Printer', opened: false, configuration: null as typeof config | null,
      async open() { this.opened = true; },
      async close() { this.opened = false; },
      async selectConfiguration() { this.configuration = config; },
      async claimInterface() {},
      async releaseInterface() {},
      async transferOut(_ep: number, data: Uint8Array) { for (const b of data) bytes.push(b); return { status: 'ok', bytesWritten: data.length }; },
    };
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        requestDevice: async () => { localStorage.setItem('e2e.usb', '1'); return device; },
        getDevices: async () => (localStorage.getItem('e2e.usb') ? [device] : []),
      },
    });
  });

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Corner Café');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`printers-${Date.now()}@example.com`);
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
  const drinks = await post('/categories', { name: 'Drinks' });
  const food = await post('/categories', { name: 'Food' });
  await post('/products', { name: 'Latte', sku: `LAT-${Date.now()}`, sellingPrice: '8000', initialStock: '50', categoryId: drinks.id });
  await post('/products', { name: 'Croissant', sku: `CRO-${Date.now()}`, sellingPrice: '5000', initialStock: '50', categoryId: food.id });
  await post('/subscription/trials', { planCode: 'pos_advanced' });
  await post('/tables', { name: '1' });
  await post('/kitchen-stations', { name: 'Bar', categoryIds: [drinks.id] });

  // A Kitchen station for Food, set up on the Printers page.
  await page.goto('/printers');
  await page.getByRole('tab', { name: 'Stations' }).click();
  await page.getByRole('button', { name: 'Add a station' }).first().click();
  const st = page.getByRole('dialog', { name: 'Add a station' });
  await st.getByRole('textbox', { name: 'Name' }).fill('Kitchen');
  await st.getByText('Food', { exact: true }).click();
  await st.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.tk', { hasText: 'Kitchen' })).toContainText('Food');

  // This till: the receipt printer, every receipt printed, and the kitchen's tickets.
  await page.getByRole('tab', { name: 'This device' }).click();
  await page.getByRole('button', { name: 'Connect a USB printer' }).click();
  await expect(page.locator('.printer__name')).toContainText('Test Receipt Printer');
  await page.getByRole('button', { name: 'Print a test page' }).click();
  await expect(page.getByText('Test page sent')).toBeVisible();
  expect(await printed(page)).toEqual({ jobs: 1, drawer: 0, pictures: expect.any(Number) });
  await page.getByLabel('After a sale').selectOption({ label: 'Print every receipt' });
  await page.getByLabel('Where Kitchen tickets print').selectOption({ label: 'On the receipt printer' });

  // A cash sale: the drawer opens and the receipt prints; the croissant goes to the kitchen.
  await page.goto('/pos');
  await page.locator('.tile', { hasText: 'Croissant' }).click();
  await page.locator('.cart__foot').getByRole('button', { name: /^Charge/ }).click();
  await page.getByRole('dialog', { name: 'Take payment' }).getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('dialog', { name: 'Sale completed' })).toBeVisible();
  await expect.poll(() => printed(page), { timeout: 15_000 }).toMatchObject({ jobs: 2, drawer: 1 });
  await page.getByRole('dialog', { name: 'Sale completed' }).getByRole('button', { name: 'New sale' }).click();

  // Opening the drawer without a sale needs a reason.
  await page.getByRole('button', { name: 'Open the cash drawer' }).click();
  const drawer = page.getByRole('dialog', { name: 'Open the cash drawer' });
  await expect(drawer.getByRole('button', { name: 'Open drawer' })).toBeDisabled();
  await drawer.getByRole('button', { name: 'Change for a customer' }).click();
  await drawer.getByRole('button', { name: 'Open drawer' }).click();
  await expect(page.getByText('Drawer opened')).toBeVisible();
  expect((await printed(page)).drawer).toBe(2);

  // A bill on table 1: leaving it sends the items; the croissant prints here, the latte waits for the bar.
  await page.getByRole('tab', { name: 'Tables' }).click();
  await page.getByRole('button', { name: 'Table 1, free' }).click();
  await page.locator('.tile', { hasText: 'Latte' }).click();
  await page.locator('.tile', { hasText: 'Croissant' }).click();
  await expect(page.locator('.bill-head__state')).toContainText('2 not sent to the kitchen');
  await page.getByRole('button', { name: 'Close bill (it stays open)' }).click();
  await expect(page.getByText('Sent to the kitchen: 2 items')).toBeVisible();
  await expect.poll(async () => (await printed(page)).jobs, { timeout: 15_000 }).toBe(3);

  await page.goto('/printers');
  await page.getByRole('tab', { name: 'Kitchen tickets' }).click();
  const bar = page.locator('.tk', { hasText: 'Bar' }).filter({ hasText: 'Table 1' });
  await expect(bar).toContainText('1 × Latte');
  await expect(bar).toContainText('Waiting for its printer');
  await expect(page.locator('.tk', { hasText: 'Kitchen' }).filter({ hasText: 'Table 1' })).toContainText('Printed');

  expect(errors).toEqual([]);
});
