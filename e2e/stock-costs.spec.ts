import { expect, test } from '@playwright/test';

/**
 * Stock costs on Pro: a new product's initial stock takes a cost per unit, and stock on hand can be
 * revalued from the product page (e.g. stock that was added without a cost).
 */
test('cost per unit on initial stock, then revalue from the product page', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Costs Mart');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Dara Kim');
  await page.getByRole('textbox', { name: 'Email' }).fill(`costs-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  await page.goto('/settings/subscription');
  await page.locator('.plan', { has: page.getByRole('heading', { name: 'Pro', exact: true }) }).getByRole('button', { name: /Start 14-day free trial/ }).click();
  await expect(page.getByText(/Trial started/)).toBeVisible();

  await page.goto('/products?new=1');
  const d = page.getByRole('dialog', { name: 'New product' });
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Bluetooth speaker');
  await d.getByRole('textbox', { name: 'SKU' }).fill('SPK');
  await d.getByRole('textbox', { name: 'Selling price' }).fill('80000');
  await d.getByRole('textbox', { name: 'Initial stock' }).fill('4');
  await d.getByRole('textbox', { name: 'Cost per unit' }).fill('45000');
  await d.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('heading', { name: 'Bluetooth speaker' })).toBeVisible();
  const averageCost = page.locator('.fact', { hasText: 'Average cost' });
  await expect(averageCost).toContainText('45,000');

  await page.getByRole('button', { name: 'Revalue' }).click();
  const m = page.getByRole('dialog', { name: 'Revalue stock' });
  await expect(m).toContainText('4 at');
  await m.getByRole('textbox', { name: 'New cost per unit' }).fill('50000');
  await m.getByRole('textbox', { name: 'Reason' }).fill('Supplier invoice was higher');
  await expect(m).toContainText('+20,000');
  await m.getByRole('button', { name: 'Revalue' }).click();
  await expect(page.getByText('Stock revalued')).toBeVisible();
  await expect(averageCost).toContainText('50,000');
  expect(errors).toEqual([]);
});
