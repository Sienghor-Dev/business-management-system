import { expect, test } from '@playwright/test';

/**
 * Item-option extras (Pro): a "free pearls" promotion on an option, and a "Take away" option that taxes the
 * item with a zero-rated code instead of VAT.
 */
test('promotion on an option and tax by option', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Pearl House');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Chan Bopha');
  await page.getByRole('textbox', { name: 'Email' }).fill(`option-extras-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  const me = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'X-Organization-Id': me.data.memberships[0].organizationId, Origin: 'http://localhost:5180' };
  const post = async (path: string, data: unknown) => {
    const r = await page.request.post(`/api/v1${path}`, { headers, data });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return (await r.json()).data;
  };
  const put = async (path: string, data: unknown) => {
    const r = await page.request.put(`/api/v1${path}`, { headers, data });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return (await r.json()).data;
  };
  await post('/subscription/trials', { planCode: 'pro' });
  const tax = (await (await page.request.get('/api/v1/finance/tax', { headers })).json()).data;
  const vat10 = tax.codes.find((c: { code: string }) => c.code === 'VAT10');
  await put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000003', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id });
  await post('/finance/tax/codes', { code: 'TAKEAWAY', name: 'Take away', treatment: 'zero_rated', appliesTo: 'sales', rate: '0' });
  const tea = await post('/products', { name: 'Milk tea', sku: `TEA-${Date.now()}`, sellingPrice: '6000', productType: 'service' });
  const toppings = await post('/option-groups', { name: 'Toppings', minSelect: 0, maxSelect: 2, options: [{ name: 'Pearls', priceDelta: '1500' }] });
  const serve = await post('/option-groups', { name: 'Serve', minSelect: 1, maxSelect: 1, options: [{ name: 'Dine in', isDefault: true }, { name: 'Take away' }] });
  await put(`/products/${tea.id}/option-groups`, { groupIds: [toppings.id, serve.id] });

  // "Take away" is taxed with the zero-rated code.
  await page.goto('/item-options');
  await page.getByRole('button', { name: 'Edit Serve' }).click();
  const form = page.getByRole('dialog', { name: 'Edit Serve' });
  await form.getByLabel('Option 2 tax').selectOption({ label: 'TAKEAWAY' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Options saved')).toBeVisible();
  await expect(page.locator('.chip__tag', { hasText: 'TAKEAWAY' })).toBeVisible();

  // Free pearls.
  await page.goto('/promotions');
  await page.getByRole('button', { name: 'New promotion' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Free pearls');
  await page.getByRole('textbox', { name: 'Percentage' }).fill('100');
  await page.getByLabel('Applies to').selectOption({ label: 'Item options (e.g. a free topping)' });
  await page.getByRole('checkbox', { name: /Pearls/ }).check({ force: true });
  await page.getByRole('button', { name: 'Save promotion' }).click();
  await expect(page.getByText('Promotion saved')).toBeVisible();
  await expect(page.getByRole('row', { name: /Free pearls/ })).toContainText('Options: Toppings: Pearls');

  // At the till: milk tea with pearls to take away: 7,500 less 1,500 free pearls, no VAT.
  await page.goto('/pos');
  await page.locator('.tile', { hasText: 'Milk tea' }).click();
  const picker = page.getByRole('dialog', { name: 'Milk tea' });
  await picker.getByRole('checkbox', { name: /Pearls/ }).click();
  await picker.getByRole('radio', { name: /Take away/ }).click();
  await picker.getByRole('button', { name: 'Add to sale' }).click();
  await expect(page.locator('.promo')).toContainText('Free pearls');
  await expect(page.locator('.sums__total')).toContainText('6,000');
  await expect(page.locator('.sums')).not.toContainText('VAT');
  // Dine in instead: VAT 10% comes back.
  await page.getByRole('button', { name: 'Change options' }).click();
  await picker.getByRole('radio', { name: /Dine in/ }).click();
  await picker.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.sums__total')).toContainText('6,600');
  expect(errors).toEqual([]);
});
