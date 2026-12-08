import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Client;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const monthStart = () => `${today().slice(0, 7)}-01`;
const SAVE_DIR = process.env.PDF_SAMPLE_DIR;

async function pdf(path: string) {
  const res = await owner.request('GET', path);
  expect(res.status, path).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/pdf');
  expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename=".+\.pdf"$/);
  const bytes = res.bytes;
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
  const doc = await PDFDocument.load(bytes);
  if (SAVE_DIR) {
    mkdirSync(SAVE_DIR, { recursive: true });
    writeFileSync(`${SAVE_DIR}/${path.split('?')[0]!.split('/').filter(Boolean).slice(-1)[0]}.pdf`, bytes);
  }
  return doc;
}

beforeAll(async () => {
  ctx = await setupTestApp();
  owner = await ctx.registerBusiness({ businessName: 'ហាងកាហ្វេ Angkor Coffee' });
  await owner.post('/subscription/trials', { planCode: 'business' });
  const accounts = (await owner.get('/finance/accounts')).body.data;
  const cash = (await owner.get('/finance/cash-accounts')).body.data[0];
  await owner.post('/finance/cash-transactions', { transactionType: 'receipt', cashAccountId: cash.id, counterAccountId: accounts.find((a: any) => a.code === '3100').id, transactionDate: today(), amount: '5000000', description: 'Owner capital' });
  const product = (await owner.post('/products', { name: 'កាហ្វេទឹកដោះគោ Iced latte', sku: 'LATTE', sellingPrice: '8000' })).body.data;
  const supplier = (await owner.post('/finance/suppliers', { name: 'ក្រុមហ៊ុន Bean Supply' })).body.data;
  const purchase = (await owner.post('/finance/purchases', { supplierId: supplier.id, purchaseDate: today(), lines: [{ productId: product.id, quantity: '20', unitCost: '3000' }] })).body.data;
  await owner.post(`/finance/purchases/${purchase.id}/post`, { receive: 'all' });
  await owner.post('/sales', { lines: [{ productId: product.id, quantity: '3' }], payments: [{ method: 'cash', amount: '24000' }] });
  const cats = (await owner.get('/finance/expense-categories')).body.data;
  await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'ជួលហាង Shop rent', amount: '800000', payNow: { cashAccountId: cash.id } });
  await owner.post('/payroll/employees', { employeeCode: 'E1', firstName: 'សុខា', lastName: 'Sok', hireDate: '2024-01-01', taxResidency: 'resident', dependents: 1, compensation: { salaryType: 'monthly', amount: '2500000', currency: 'KHR', effectiveFrom: '2024-01-01' } });
});
afterAll(async () => ctx.close());

describe('PDF exports', () => {
  it('financial statements', async () => {
    for (const path of ['/finance/reports/profit-and-loss', '/finance/reports/balance-sheet', '/finance/reports/cash-flow', '/finance/trial-balance', '/finance/reports/tax-summary']) {
      const doc = await pdf(`${path}?format=pdf&from=${monthStart()}&to=${today()}`);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
      expect(doc.getTitle()).toMatch(/Angkor Coffee/);
    }
  });

  it('tabular reports', async () => {
    for (const path of ['receivables-aging', 'payables-aging', 'inventory-valuation', 'expenses', 'product-profitability', 'purchases']) {
      await pdf(`/finance/reports/${path}?format=pdf&from=${monthStart()}&to=${today()}`);
    }
    // CSV and JSON still work on the same endpoints.
    expect((await owner.request('GET', '/finance/reports/expenses?format=csv')).headers.get('content-type')).toMatch(/text\/csv/);
    expect((await owner.get('/finance/reports/expenses')).body.data.length).toBeGreaterThan(0);
  });

  it('payslips and payroll summary', async () => {
    const run = (await owner.post('/payroll/runs', { name: 'Monthly payroll', periodStart: monthStart(), periodEnd: today(), paymentDate: today() })).body.data;
    await owner.post(`/payroll/runs/${run.id}/calculate`, {});
    await owner.post(`/payroll/runs/${run.id}/approve`, {});
    const slip = (await owner.get(`/payroll/runs/${run.id}`)).body.data.payslips[0];
    const doc = await pdf(`/payroll/runs/${run.id}/payslips/${slip.id}?format=pdf`);
    expect(doc.getTitle()).toMatch(/Payslip/);
    await pdf(`/payroll/summary?format=pdf&from=${monthStart()}&to=${today()}`);
  });

  it('keeps permissions and tenant isolation', async () => {
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.request('GET', '/finance/reports/profit-and-loss?format=pdf')).status).toBe(403);
    const other = await ctx.registerBusiness();
    await other.post('/subscription/trials', { planCode: 'business' });
    const runs = (await owner.get('/payroll/runs')).body.data;
    const slip = (await owner.get(`/payroll/runs/${runs[0].id}`)).body.data.payslips[0];
    expect((await other.request('GET', `/payroll/runs/${runs[0].id}/payslips/${slip.id}?format=pdf`)).status).toBe(404);
  });
});
