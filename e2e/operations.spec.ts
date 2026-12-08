import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const WRANGLER_LOG = process.env.WRANGLER_LOG;

test('refund, void, receipt upload, period close/reopen and password reset through the UI', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const email = `ops-${Date.now()}@example.com`;

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Business name' }).fill('Ops Store');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Rith Ops');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create business' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();

  await page.goto('/products?new=1');
  const d = page.getByRole('dialog', { name: 'New product' });
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill('Iced Coffee');
  await d.getByRole('textbox', { name: 'SKU' }).fill('ICED');
  await d.getByRole('textbox', { name: 'Selling price' }).fill('6000');
  await d.getByRole('textbox', { name: 'Initial stock' }).fill('10');
  await d.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('heading', { name: 'Iced Coffee' })).toBeVisible();

  const sell = async (qty: number) => {
    await page.goto('/pos');
    const tile = page.locator('.tile', { hasText: 'Iced Coffee' });
    for (let i = 0; i < qty; i++) await tile.click();
    await page.getByRole('button', { name: /^Charge/ }).click();
    await page.getByRole('button', { name: 'Complete sale' }).click();
    await expect(page.getByRole('heading', { name: 'Sale completed' })).toBeVisible();
    await page.getByRole('button', { name: 'View sale' }).click();
    await expect(page.getByRole('heading', { name: /SAL-/ })).toBeVisible();
  };

  // Refund 1 of 2 with restock.
  await sell(2);
  await page.getByRole('button', { name: 'Refund' }).click();
  const refund = page.getByRole('dialog', { name: 'Refund items' });
  await refund.getByRole('textbox', { name: /Refund quantity/ }).fill('1');
  await refund.getByRole('textbox', { name: 'Reason' }).fill('Spilled');
  await refund.getByRole('button', { name: 'Refund' }).click();
  await expect(page.getByText('Refund recorded')).toBeVisible();
  await expect(page.getByRole('cell', { name: /RFD-000001/ })).toBeVisible();

  // Void a same-day sale (reason required).
  await sell(1);
  await page.getByRole('button', { name: 'Void sale' }).click();
  const v = page.getByRole('dialog', { name: /Void SAL-/ });
  await expect(v.getByRole('button', { name: 'Void sale' })).toBeDisabled();
  await v.getByRole('textbox', { name: 'Reason' }).fill('Rang up twice');
  await v.getByRole('button', { name: 'Void sale' }).click();
  await expect(page.getByText('This sale was voided')).toBeVisible();
  await page.goto('/inventory');
  await expect(page.getByRole('row', { name: /Iced Coffee/ })).toContainText('9'); // 10 − 2 + 1 refund − 1 + 1 void

  // Finance: expense with an uploaded receipt.
  await page.goto('/settings/subscription');
  await page.locator('.plan', { has: page.getByRole('heading', { name: 'Business', exact: true }) }).getByRole('button', { name: /Start 14-day free trial/ }).click();
  await expect(page.getByText(/Trial started/)).toBeVisible();
  await page.goto('/finance/expenses');
  await page.getByRole('button', { name: 'Record expense' }).click();
  const exp = page.getByRole('dialog', { name: 'Record expense' });
  await exp.getByRole('textbox', { name: 'Description' }).fill('Water bill');
  await exp.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Utilities' });
  await exp.getByRole('textbox', { name: 'Amount' }).fill('40000');
  await exp.getByRole('button', { name: 'Submit' }).click();
  await page.getByRole('cell', { name: /Water bill/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Water bill' });
  await drawer.locator('input[type=file]').setInputFiles({ name: 'water-bill.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% test receipt\n') });
  await expect(drawer.getByRole('button', { name: 'water-bill.pdf' })).toBeVisible();
  await drawer.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Expense approved')).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Remove' })).toHaveCount(0); // retained after approval
  await page.keyboard.press('Escape');

  // Close the current period: further sales are refused until an audited reopen.
  await page.goto('/finance/closing');
  await page.getByRole('tab', { name: 'Accounting periods' }).click();
  await page.getByRole('button', { name: 'Close…' }).first().click();
  const close = page.getByRole('dialog', { name: /^Close / });
  await expect(close.getByText('Trial balance balances')).toBeVisible();
  const ack = close.getByText('I have reviewed the warnings');
  if (await ack.isVisible()) await ack.click();
  await close.getByRole('button', { name: 'Close period' }).click();
  await expect(page.getByText('Period closed')).toBeVisible();
  await page.goto('/pos');
  await page.locator('.tile', { hasText: 'Iced Coffee' }).click();
  await page.getByRole('button', { name: /^Charge/ }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByText(/is closed/)).toBeVisible();
  await page.goto('/finance/closing');
  await page.getByRole('tab', { name: 'Accounting periods' }).click();
  await page.getByRole('button', { name: 'Reopen' }).first().click();
  const reopen = page.getByRole('dialog', { name: /Reopen/ });
  await reopen.getByRole('textbox', { name: 'Reason' }).fill('Late supplier invoice');
  await reopen.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Period reopened')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Reopened by Rith Ops — Late supplier invoice/ })).toBeVisible();

  // Forgot password, using the development email log.
  if (WRANGLER_LOG) {
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect.poll(() => readFileSync(WRANGLER_LOG, 'utf8').includes(`[email to ${email}]`), { timeout: 10_000 }).toBe(true);
    const log = readFileSync(WRANGLER_LOG, 'utf8');
    const link = log.slice(log.lastIndexOf(`[email to ${email}]`)).match(/https?:\/\/\S+reset-password\/\S+/)![0];
    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Choose a password' })).toBeVisible();
    await page.getByRole('textbox', { name: 'New password' }).fill('new-correct-horse-1');
    await page.getByRole('textbox', { name: 'Confirm password' }).fill('new-correct-horse-1');
    await page.getByRole('button', { name: 'Save password' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill('new-correct-horse-1');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Rith/ })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
