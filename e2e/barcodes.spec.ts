import { expect, test, type Page } from '@playwright/test';

/**
 * Barcodes: a product gets a generated store barcode; at the till a scanner's code adds the item wherever the
 * cursor is (and an unknown code says so); the phone camera adds items too; labels print on A4 sticker sheets
 * from the product's page; the Printers page tests a scanner.
 */

/** A scanner: the characters a few milliseconds apart, then Enter. */
const scan = async (page: Page, code: string) => {
  await page.keyboard.type(code, { delay: 4 });
  await page.keyboard.press('Enter');
};

test('generate, scan, camera and A4 labels', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A camera whose reader sees whatever code the test holds up (window.__cameraCode), once.
  await context.addInitScript(() => {
    const w = window as unknown as { __cameraCode: string | null; BarcodeDetector: unknown };
    w.__cameraCode = null;
    w.BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['ean_13', 'code_128', 'qr_code'];
      }
      async detect() {
        const c = w.__cameraCode;
        w.__cameraCode = null;
        return c ? [{ rawValue: c }] : [];
      }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext('2d')!;
      setInterval(() => ctx.fillRect(Math.random() * 300, Math.random() * 220, 20, 20), 50);
      return canvas.captureStream(10);
    };
  });

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Mini Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sok Dara');
  await page.getByRole('textbox', { name: 'Email' }).fill(`barcodes-${Date.now()}@example.com`);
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
  await post('/products', { name: 'Angkor beer', sku: 'BEER', barcode: '8850999220017', sellingPrice: '4000', initialStock: '50' });
  await post('/products', { name: 'Cola', sku: 'COLA', barcode: '036000291452', sellingPrice: '3000', initialStock: '50' });

  // A new product with a generated barcode.
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Num pang');
  await page.getByRole('textbox', { name: 'SKU' }).fill('NUMPANG');
  await page.getByRole('button', { name: 'Generate a barcode' }).click();
  const barcode = await page.getByRole('textbox', { name: 'Barcode' }).inputValue();
  expect(barcode).toMatch(/^200\d{10}$/);
  await page.getByRole('textbox', { name: 'Selling price' }).fill('2500');
  await page.getByRole('textbox', { name: 'Initial stock' }).fill('20');
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByText('Product created')).toBeVisible();

  // The till: a scan with the focus on a product tile adds the scanned item, not the tile's.
  await page.goto('/pos');
  await page.locator('.tile', { hasText: 'Cola' }).click();
  await scan(page, '8850999220017');
  await expect(page.getByLabel('Quantity of Angkor beer')).toHaveValue('1');
  await expect(page.getByLabel('Quantity of Cola')).toHaveValue('1');
  // With the cursor in a quantity, the scan stays out of it. A UPC-A read with its leading 0 still matches.
  await page.getByLabel('Quantity of Cola').click();
  await scan(page, '0036000291452');
  await expect(page.getByLabel('Quantity of Cola')).toHaveValue('2');
  // In the search box, the generated code.
  await page.getByRole('searchbox', { name: 'Search products or scan a barcode' }).click();
  await scan(page, barcode);
  await expect(page.getByLabel('Quantity of Num pang')).toHaveValue('1');
  await expect(page.getByRole('searchbox', { name: 'Search products or scan a barcode' })).toHaveValue('');
  // A code no product has.
  await page.locator('.tile', { hasText: 'Cola' }).focus();
  await scan(page, '9999999999994');
  await expect(page.getByText('No product with this barcode')).toBeVisible();

  // The camera.
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  const cam = page.getByRole('dialog', { name: 'Scan with the camera' });
  await expect(cam.locator('video')).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __cameraCode: string }).__cameraCode = '8850999220017'));
  await expect(cam.getByText('Read 8850999220017')).toBeVisible();
  await expect(page.getByLabel('Quantity of Angkor beer')).toHaveValue('2');
  await cam.getByRole('button', { name: 'Done' }).click();
  await expect(cam).toBeHidden();

  // Labels on an A4 sticker sheet, from the product's page.
  await page.goto('/products');
  await page.getByText('Num pang').click();
  await page.getByRole('link', { name: 'Print labels' }).click();
  await expect(page).toHaveURL(/\/labels\?ids=/);
  await expect(page.getByText('Num pang')).toBeVisible();
  await page.getByRole('combobox', { name: 'Print on' }).selectOption('a4-21');
  await page.getByLabel('Labels already used').fill('2');
  // A scanner adds a product here too.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await scan(page, '8850999220017');
  await expect(page.getByText('Angkor beer')).toBeVisible();
  const [sheet] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Print 2 labels' }).click()]);
  await expect(sheet.locator('.sheet')).toHaveCount(1);
  await expect(sheet.locator('.label--used')).toHaveCount(2);
  await expect(sheet.locator('.bc--ean svg')).toHaveCount(2);
  await expect(sheet.locator(`svg[aria-label="Barcode ${barcode}"]`)).toHaveCount(1);

  // The Printers page tests a scanner.
  await page.goto('/printers');
  await page.getByRole('textbox', { name: 'Test the scanner' }).click();
  await scan(page, barcode);
  await expect(page.getByRole('status').filter({ hasText: 'Num pang' })).toBeVisible();

  expect(errors).toEqual([]);
});
