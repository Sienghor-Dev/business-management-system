import { expect, test } from '@playwright/test';

/**
 * Phase 8 settings screens through the real UI → Vite → Workers runtime → PostgreSQL:
 * approval policies, second-approval state on expenses, tax on income (prepayment, exemptions,
 * rule versions, credit reconciliation), NSSF version review and the aging allocation toggle.
 */
test('Phase 8 settings: approval policies, tax on income, NSSF review and aging allocation', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const nextYear = now.getFullYear() + 1;

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Phase 8 Trading');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Sokha Chan');
  await page.getByRole('textbox', { name: 'Email' }).fill(`phase8-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  await page.goto('/settings/subscription');
  await page.locator('.plan', { has: page.getByRole('heading', { name: 'Business', exact: true }) }).getByRole('button', { name: /Start 14-day free trial/ }).click();
  await expect(page.getByText(/Trial started/)).toBeVisible();

  // Approval policies: self-approval only as sole approver; second approval from 500,000.
  await page.goto('/finance/accounts');
  await page.getByRole('tab', { name: 'Accounting policies' }).click();
  await page.getByRole('combobox', { name: 'Approving your own expenses' }).selectOption('sole_approver_only');
  await expect(page.getByRole('textbox', { name: 'Largest own expense staff may approve' })).toHaveCount(0);
  await page.getByRole('switch', { name: /Require a second approver/ }).check({ force: true });
  await page.getByRole('textbox', { name: 'Second approval from' }).fill('500000');
  await page.getByRole('button', { name: 'Save policies' }).click();
  await expect(page.getByText('Accounting policies saved')).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Accounting policies' }).click();
  await expect(page.getByRole('combobox', { name: 'Approving your own expenses' })).toHaveValue('sole_approver_only');
  await expect(page.getByRole('textbox', { name: 'Second approval from' })).toHaveValue(/^500,?000$/);

  // A sole owner can still approve a large expense: second approval waived, self-approval flagged.
  await page.goto('/finance/expenses');
  await page.getByRole('button', { name: 'Record expense' }).click();
  const exp = page.getByRole('dialog', { name: 'Record expense' });
  await exp.getByRole('textbox', { name: 'Description' }).fill('Shop rent');
  await exp.getByRole('combobox', { name: 'Category' }).selectOption({ index: 1 });
  await exp.getByRole('textbox', { name: 'Amount' }).fill('800000');
  await exp.getByRole('button', { name: 'Submit' }).click();
  await page.getByRole('cell', { name: /Shop rent/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Shop rent' });
  await drawer.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Expense approved')).toBeVisible();
  await expect(drawer.getByText('self-approved')).toBeVisible();
  await page.keyboard.press('Escape');

  // Tax on income: off by default; enable from this month, calculate and record a month.
  await page.goto('/finance/tax');
  await page.getByRole('tab', { name: 'Tax on income' }).click();
  await expect(page.getByText('Pending tax-adviser verification')).toBeVisible();
  await expect(page.getByText('Prepayment is switched off for this business.')).toBeVisible();
  await expect(page.getByRole('cell', { name: /prepayment of tax on income/i }).first()).toBeVisible();
  await page.getByRole('switch', { name: /Monthly prepayment of tax on income/ }).check({ force: true });
  await expect(page.getByRole('textbox', { name: 'First month' })).toHaveValue(thisMonth);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Tax on income settings saved')).toBeVisible();
  await page.getByRole('textbox', { name: 'Month to calculate' }).fill(thisMonth);
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText(/: 0 ៛ due /).first()).toBeVisible();
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Record' }) });
  await expect(row.getByText('draft')).toBeVisible();
  await row.getByRole('button', { name: 'Record' }).click();
  await expect(page.getByText(/^Recorded /)).toBeVisible();
  await expect(page.getByText('Expected balance equals the prepaid tax account.')).toBeVisible();

  // Exemption and a forward-only rule version.
  await page.getByRole('button', { name: 'Add exemption' }).click();
  const ex = page.getByRole('dialog', { name: 'Add exemption' });
  await ex.getByRole('textbox', { name: 'Description' }).fill('QIP tax holiday');
  await ex.getByLabel('From').fill(`${nextYear}-01-01`);
  await ex.getByLabel('To (inclusive)').fill(`${nextYear + 2}-12-31`);
  await ex.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Exemption added')).toBeVisible();
  await expect(page.getByRole('cell', { name: /QIP tax holiday/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Prepayment version' }).click();
  const rule = page.getByRole('dialog', { name: 'New prepayment rule version' });
  await rule.getByRole('textbox', { name: /Rate/ }).fill('1.5');
  await rule.getByLabel('Effective from').fill(`${nextYear}-01-01`);
  await rule.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByText('Rule version added — pending adviser verification')).toBeVisible();
  await expect(page.getByRole('cell', { name: /^1\.50?%$/ })).toBeVisible();

  // NSSF: versions with sources and review status; record an adviser review.
  await page.getByRole('tab', { name: 'Salary tax & NSSF' }).click();
  await expect(page.getByText('Pending payroll adviser review')).toBeVisible();
  await expect(page.getByText(/234\/26/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Review' }).first().click();
  const review = page.getByRole('dialog', { name: 'Record adviser review' });
  await review.getByRole('textbox', { name: 'Review note' }).fill('Checked against the Khmer text by our payroll adviser');
  await review.getByRole('button', { name: 'Save review' }).click();
  await expect(page.getByText('Marked as verified')).toBeVisible();
  await expect(page.getByText('verified', { exact: true }).first()).toBeVisible();

  // Aging allocation toggle.
  await page.goto('/finance/reports');
  await page.getByRole('combobox', { name: 'Report' }).selectOption({ label: 'Payables aging' });
  await expect(page.getByText(/payments applied oldest first/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Payment allocation' }).selectOption('explicit');
  await expect(page.getByText(/payments as allocated/)).toBeVisible();
  await expect(page.getByRole('cell', { name: /No supplier|Shop rent/ }).first()).toBeVisible();

  expect(errors).toEqual([]);
});
