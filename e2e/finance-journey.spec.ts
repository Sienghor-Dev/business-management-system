import { expect, test, type Page } from '@playwright/test';

const shots = process.env.E2E_SCREENSHOTS;
const snap = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

test('Finance & payroll screens: trial, purchase, expense, statements, payroll', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/status of (401|402|403|404|422)/.test(m.text()) && errors.push(`console: ${m.text()}`));

  // Register and set up.
  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Mekong Traders');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sophea Chan');
  await page.getByRole('textbox', { name: 'Email' }).fill(`fin-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  // Locked module shows an upgrade page, not a broken one.
  await page.goto('/finance/purchases');
  await expect(page.getByRole('heading', { name: /part of Finance & Accounting/ })).toBeVisible();
  await snap(page, 'f01-locked');

  // Start the Finance trial from the marketplace.
  await page.goto('/settings/subscription');
  await page.locator('.plan', { has: page.getByRole('heading', { name: 'Business', exact: true }) }).getByRole('button', { name: /Start 14-day free trial/ }).click();
  await expect(page.getByText(/Trial started/)).toBeVisible();

  // Product to buy.
  await page.goto('/products?new=1');
  const drawer = page.getByRole('dialog', { name: 'New product' });
  await drawer.getByRole('textbox', { name: 'Name', exact: true }).fill('Jasmine Rice 25kg');
  await drawer.getByRole('textbox', { name: 'SKU' }).fill('RICE-25');
  await drawer.getByRole('textbox', { name: 'Selling price' }).fill('95000');
  await drawer.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('heading', { name: 'Jasmine Rice 25kg' })).toBeVisible();

  // Purchase: new supplier inline, 10 bags at 80,000, post and receive.
  await page.goto('/finance/purchases/new');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const sup = page.getByRole('dialog', { name: 'New supplier' });
  await sup.getByRole('textbox', { name: 'Name' }).fill('Battambang Mill');
  await sup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('combobox', { name: 'Supplier' })).toHaveValue(/.+/);
  await page.getByRole('combobox', { name: /Add a product/ }).fill('RICE-25');
  await page.getByRole('option', { name: /Jasmine Rice/ }).click();
  await page.getByRole('textbox', { name: 'Qty' }).fill('10');
  await page.getByRole('textbox', { name: 'Unit cost' }).fill('80000');
  await expect(page.getByText(/800,000/).first()).toBeVisible();
  await snap(page, 'f02-purchase-form');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: /PUR-000001/ })).toBeVisible();
  await page.getByRole('button', { name: 'Post' }).click();
  await page.getByRole('dialog', { name: 'Post purchase' }).getByRole('button', { name: 'Post purchase' }).click();
  await expect(page.getByText('Purchase posted')).toBeVisible();
  await snap(page, 'f03-purchase-detail');

  // Expense paid on the spot.
  await page.goto('/finance/expenses');
  await page.getByRole('button', { name: 'Record expense' }).click();
  const exp = page.getByRole('dialog', { name: 'Record expense' });
  await exp.getByRole('textbox', { name: 'Description' }).fill('Electricity November');
  await exp.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Electricity' });
  await exp.getByRole('textbox', { name: 'Amount' }).fill('250000');
  await exp.getByRole('switch', { name: /Already paid/ }).check({ force: true });
  await exp.getByRole('button', { name: 'Record & pay' }).click();
  await expect(page.getByText('Expense recorded and paid')).toBeVisible();
  await snap(page, 'f04-expenses');

  // Sell 2 bags at the POS so the P&L has revenue and cost.
  await page.goto('/pos');
  const tile = page.locator('.tile', { hasText: 'Jasmine Rice' });
  await tile.click();
  await tile.click();
  await page.getByRole('button', { name: /Charge 190,000/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByRole('heading', { name: 'Sale completed' })).toBeVisible();
  await page.getByRole('button', { name: 'New sale' }).click();

  // Statements.
  await page.goto('/finance/reports');
  await expect(page.locator('.st-line.st-key', { hasText: 'Gross profit' })).toContainText('30,000');
  await expect(page.locator('.st-line.st-total')).toContainText('-220,000');
  await snap(page, 'f05-profit-and-loss');
  await page.getByRole('combobox', { name: 'Report' }).selectOption('bs');
  await expect(page.locator('.st-line.st-total')).toContainText('Total liabilities');
  await expect(page.getByText('Assets do not equal')).toHaveCount(0);
  await snap(page, 'f06-balance-sheet');

  // Journals & trial balance.
  await page.goto('/finance/journals');
  await expect(page.getByRole('cell', { name: /Purchase PUR-000001/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Trial balance' }).click();
  await expect(page.getByText('Balanced', { exact: true })).toBeVisible();
  await snap(page, 'f07-trial-balance');

  // Payroll: employee, run, calculate, approve, payslip.
  await page.goto('/payroll');
  await page.getByRole('button', { name: 'Add employee' }).click();
  const emp = page.getByRole('dialog', { name: 'New employee' });
  await emp.getByRole('textbox', { name: 'Employee ID' }).fill('E001');
  await emp.getByRole('textbox', { name: 'First name' }).fill('Vanna');
  await emp.getByRole('textbox', { name: 'Last name' }).fill('Kim');
  await emp.getByRole('textbox', { name: 'Amount' }).fill('2000000');
  await emp.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Employee saved')).toBeVisible();
  await page.getByRole('button', { name: 'New payroll run' }).click();
  await page.getByRole('dialog', { name: 'New payroll run' }).getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: /^Payroll / })).toBeVisible();
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('Payroll calculated')).toBeVisible();
  await expect(page.getByRole('cell', { name: /25,000/ })).toBeVisible(); // 5% × 500,000 above the 1.5M threshold
  await snap(page, 'f08-payroll-run');
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await page.getByRole('dialog', { name: /Approve this payroll/ }).getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Payroll approved and posted')).toBeVisible();

  // Every remaining Finance screen renders without errors.
  for (const [path, heading] of [
    ['/finance/accounts', 'Chart of accounts'], ['/finance/cash', 'Cash & bank'], ['/finance/cash-sessions', 'Cash register'],
    ['/finance/closing', 'Opening balances & closing'], ['/finance/tax', 'Tax'], ['/finance/customers', 'Customers'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await snap(page, `f09-${path.split('/').pop()}`);
  }
  expect(errors).toEqual([]);
});
