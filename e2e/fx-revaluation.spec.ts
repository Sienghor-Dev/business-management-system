import { expect, test } from '@playwright/test';

/** B5 through the real UI: a riel shop owing a supplier $100 revalues it at a month-end rate of 4,000. */
test('month-end revaluation of a dollar payable', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Revalue Trading');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Lim Sophea');
  await page.getByRole('textbox', { name: 'Email' }).fill(`b5-${Date.now()}@example.com`);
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
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
  await api('/subscription/trials', { planCode: 'business' });
  await api('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4100', rateDate: today });
  const supplier = await api('/finance/suppliers', { name: 'Saigon Packaging' });
  const cats = (await (await page.request.get('/api/v1/finance/expense-categories', { headers })).json()).data;
  const e = await api('/finance/expenses', { categoryId: cats[0].id, expenseDate: today, description: 'Boxes', supplierId: supplier.id, amount: '100', currency: 'USD' });
  await api(`/finance/expenses/${e.id}/decision`, { decision: 'approve' });

  await page.goto('/finance/closing');
  await page.getByRole('tab', { name: 'Accounting periods' }).click();
  // The current month's row (posting the reversal also opens next month's period).
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'Asia/Phnom_Penh' }).format(new Date());
  const row = page.getByRole('row', { name: new RegExp(monthName) });
  await row.getByRole('button', { name: 'Revalue…' }).click();
  const drawer = page.getByRole('dialog', { name: /Revalue foreign balances/ });
  await expect(drawer).toContainText('Saigon Packaging');
  await expect(drawer.locator('.result')).toContainText('Already at the closing rate');
  // Month-end rate 4,000: the $100 payable is now 400,000 ៛ instead of 410,000 ៛ → gain 10,000 ៛.
  await drawer.getByRole('textbox', { name: 'Closing rate USD' }).fill('4000');
  await expect(drawer.locator('.result')).toContainText('Unrealised exchange gain');
  await expect(drawer.locator('.result')).toContainText('10,000');
  await drawer.getByRole('button', { name: 'Post revaluation' }).click();
  await page.getByRole('dialog', { name: /Post unrealised gain/ }).getByRole('button', { name: 'Post revaluation' }).click();
  await expect(page.getByText('Foreign balances revalued')).toBeVisible();
  await expect(drawer.locator('.history')).toContainText('1 USD = 4000 KHR');
  await page.keyboard.press('Escape');

  // The close checklist now shows the item as done.
  await row.getByRole('button', { name: 'Close…' }).click();
  const check = page.getByRole('dialog', { name: /^Close / });
  await expect(check.locator('li', { hasText: 'Foreign balances revalued' })).toContainText('at the closing rate (1 USD = 4000 KHR)');
  expect(errors).toEqual([]);
});
