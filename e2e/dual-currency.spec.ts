import { expect, test } from '@playwright/test';

/**
 * Plan B through the real UI: a dollar shop sets today's riel rate at the till, opens the register with a
 * dollar float and a riel float, sells a $13 item paid $10 + 20,500 ៛ with change in riel, and counts
 * both drawers at closing.
 */
test('dollar shop: two-currency cash, change in riel, a drawer per currency', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Dollar Corner');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sok Dara');
  await page.getByRole('textbox', { name: 'Email' }).fill(`fx-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const post = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers, data });
    expect(r.status(), await r.text()).toBeLessThan(300);
  };
  await post('/organization/base-currency', { currency: 'USD' });
  await post('/subscription/trials', { planCode: 'business' });
  await post('/products', { name: 'Iced latte', sku: `IL-${Date.now()}`, sellingPrice: '13', initialStock: '20' });
  await page.goto('/pos'); // reload the session with the new base currency

  // No riel rate yet: the owner sets today's rate from the till.
  await expect(page.locator('.fx')).toContainText('No USD rate yet');
  await page.getByRole('button', { name: "Set today's rate" }).click();
  await page.getByRole('textbox', { name: 'Exchange rate' }).fill('4100');
  await page.getByRole('button', { name: 'Save rate' }).click();
  await expect(page.locator('.fx')).toContainText('1 USD = 4,100');

  // Open the register with $20 and 40,000 ៛.
  await page.goto('/finance/cash-sessions');
  await page.getByLabel('Opening float (USD)').fill('20');
  await page.getByLabel('Opening float (KHR)').fill('40000');
  await page.getByRole('button', { name: 'Open register' }).click();
  await expect(page.getByRole('region', { name: 'KHR drawer' })).toContainText('Cash on hand (KHR)');

  // Sell: $13 = 53,300 ៛; paid $10 + 20,500 ៛ → change $2 = 8,200 ៛.
  await page.goto('/pos');
  await page.locator('.tile', { hasText: 'Iced latte' }).click();
  await expect(page.locator('.sums__alt')).toContainText('53,300');
  await page.locator('.cart__foot').getByRole('button', { name: /Charge/ }).click();
  await page.getByLabel('Cash received (USD)').fill('10');
  await page.getByLabel('Cash received (KHR)').fill('20500');
  await expect(page.getByRole('radio', { name: /Riel/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.change')).toContainText('8,200');
  await page.getByRole('button', { name: 'Complete sale' }).click();
  const receipt = page.getByRole('dialog', { name: 'Sale completed' });
  await expect(receipt).toContainText('Total in KHR');
  await expect(receipt).toContainText('53,300');
  await expect(receipt.locator('.receipt__sums')).toContainText('8,200');
  await receipt.getByRole('button', { name: 'New sale' }).click();

  // Each drawer expects its own currency: $30 and 52,300 ៛.
  await page.goto('/finance/cash-sessions');
  await expect(page.getByRole('region', { name: 'USD drawer' }).locator('.expected')).toContainText('30.00');
  await expect(page.getByRole('region', { name: 'KHR drawer' }).locator('.expected')).toContainText('52,300');
  await page.getByRole('button', { name: 'Close & count' }).click();
  await page.getByLabel('USD counted').fill('30');
  await page.getByLabel('KHR counted').fill('52300');
  await expect(page.locator('.count__var.ok')).toHaveCount(2);
  await page.getByRole('button', { name: 'Close register' }).click();
  await expect(page.getByText('Register closed')).toBeVisible();
  await expect(page.getByRole('row', { name: /Sok Dara/ })).toContainText(/approved/i);
  expect(errors).toEqual([]);
});
