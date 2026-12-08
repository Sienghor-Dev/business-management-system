import { expect, test, type Page } from '@playwright/test';

const shots = process.env.E2E_SCREENSHOTS;
const snap = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
};

test('Scenario A: register, add a product, receive 20, sell 3, 17 remain', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto('/register');
  await snap(page, '01-register');
  await page.getByLabel('Business name').fill('Sunrise Mart');
  await page.getByLabel('Your name').fill('Dara Sok');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();

  await expect(page.getByRole('heading', { name: /Tell us about Sunrise Mart/ })).toBeVisible();
  await snap(page, '02-onboarding');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Dara/ })).toBeVisible();
  await snap(page, '03-dashboard-empty');

  // Category + product
  await page.goto('/categories');
  await page.getByRole('button', { name: 'New category' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Drinks');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Category saved')).toBeVisible();

  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'New product' });
  await drawer.getByRole('textbox', { name: 'Name', exact: true }).fill('Coca-Cola 330ml');
  await drawer.getByRole('textbox', { name: 'SKU' }).fill('COKE-330');
  await drawer.getByRole('textbox', { name: 'Selling price' }).fill('2500');
  await drawer.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Drinks' });
  await drawer.getByRole('textbox', { name: 'Minimum stock' }).fill('5');
  await snap(page, '04-product-form');
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('heading', { name: 'Coca-Cola 330ml' })).toBeVisible();

  // Receive 20
  await page.getByRole('link', { name: 'Receive' }).click();
  await expect(page.getByRole('cell', { name: /COKE-330/ })).toBeVisible();
  await page.getByRole('textbox', { name: 'Quantity' }).fill('20');
  await page.getByRole('textbox', { name: 'Reference' }).fill('DN-1001');
  await page.getByRole('button', { name: /Record receive stock/ }).click();
  await expect(page.getByText(/STK-000001 recorded/)).toBeVisible();
  await snap(page, '05-movements');

  // Sell 3 at the POS
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Coca-Cola 330ml' });
  await expect(tile).toContainText('20');
  await tile.click();
  await tile.click();
  await tile.click();
  await expect(page.getByRole('button', { name: /Charge 7,500/ })).toBeVisible();
  await snap(page, '06-pos-cart');
  await page.getByRole('button', { name: /Charge 7,500/ }).click();
  await page.getByLabel(/Cash received \(KHR\)/).fill('10000');
  await expect(page.getByText('2,500 ៛').last()).toBeVisible();
  await snap(page, '07-checkout');
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('heading', { name: 'Sale completed' })).toBeVisible();
  await expect(page.getByText('SAL-000001').first()).toBeVisible();
  await snap(page, '08-receipt');
  await page.getByRole('button', { name: 'New sale' }).click();
  await expect(tile).toContainText('17');

  // Reports and dashboard reflect the sale
  await page.goto('/');
  await expect(page.locator('.metric', { hasText: "Today's sales" })).toContainText('7,500');
  await snap(page, '09-dashboard');
  await page.goto('/reports');
  await expect(page.getByRole('cell', { name: '7,500 ៛' }).first()).toBeVisible();
  await snap(page, '10-reports');
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Business', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Start 14-day free trial/ }).first()).toBeVisible();
  await snap(page, '11-subscription');
});
