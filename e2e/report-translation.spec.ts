import { expect, test } from '@playwright/test';

/** B6 through the real UI: a riel shop views its P&L and balance sheet in dollars. */
test('statements shown in the other currency', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Translate Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Heng Rithy');
  await page.getByRole('textbox', { name: 'Email' }).fill(`b6-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const api = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers, data });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return (await r.json()).data;
  };
  const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date(Date.now() + offset * 86_400_000));
  await api('/subscription/trials', { planCode: 'business' });
  await api('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4100', rateDate: day(-40) });
  const p = await api('/products', { name: 'Repair service', sku: `RS-${Date.now()}`, sellingPrice: '41000', productType: 'service', trackInventory: false });
  await api('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '41000' }] });

  await page.goto('/finance/reports');
  await page.getByRole('combobox', { name: 'Report' }).selectOption({ label: 'Profit & loss' });
  await expect(page.locator('.statement')).toContainText('41,000');
  await page.getByRole('combobox', { name: 'Show amounts in' }).selectOption({ label: 'In USD (translated)' });
  await expect(page.locator('.translated')).toContainText('Translated at the average rate 1 USD = 4,100');
  await expect(page.locator('.st-total')).toContainText('$10.00');

  await page.getByRole('combobox', { name: 'Report' }).selectOption({ label: 'Balance sheet' });
  await expect(page.locator('.translated')).toContainText('closing rate 1 USD = 4,100');
  await expect(page.locator('.statement')).toContainText('$10.00');
  await page.getByRole('combobox', { name: 'Show amounts in' }).selectOption({ label: 'In KHR (books)' });
  await expect(page.locator('.translated')).toHaveCount(0);
  await expect(page.locator('.statement')).toContainText('41,000');
  expect(errors).toEqual([]);
});
