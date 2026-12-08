import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

/**
 * Security: a tenant must never be able to read, change, or *reference* another
 * tenant's records — including by putting a foreign id inside a request body.
 * Every attempt must fail without creating anything.
 */
let ctx: TestContext;
let a: Client;
let b: Client;
const A: Record<string, string> = {};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

beforeAll(async () => {
  ctx = await setupTestApp();
  a = await ctx.registerBusiness({ businessName: 'Tenant A' });
  b = await ctx.registerBusiness({ businessName: 'Tenant B' });
  for (const c of [a, b]) await c.post('/subscription/trials', { planCode: 'business' });
  A.category = (await a.post('/categories', { name: 'A drinks' })).body.data.id;
  A.product = (await a.post('/products', { name: 'A Cola', sku: 'A-COLA', sellingPrice: '1000', initialStock: '10' })).body.data.id;
  A.supplier = (await a.post('/finance/suppliers', { name: 'A Supplier' })).body.data.id;
  A.expenseCategory = (await a.get('/finance/expense-categories')).body.data[0].id;
  const accounts = (await a.get('/finance/accounts')).body.data;
  A.account = accounts.find((x: any) => x.code === '1110').id;
  A.equity = accounts.find((x: any) => x.code === '3100').id;
  A.cashAccount = (await a.get('/finance/cash-accounts')).body.data[0].id;
  A.purchase = (await a.post('/finance/purchases', { supplierId: A.supplier, purchaseDate: today(), lines: [{ productId: A.product, quantity: '1', unitCost: '500' }] })).body.data.id;
  A.expense = (await a.post('/finance/expenses', { categoryId: A.expenseCategory, expenseDate: today(), description: 'A rent', amount: '1000' })).body.data.id;
  A.sale = (await a.post('/sales', { lines: [{ productId: A.product, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })).body.data.id;
  A.employee = (await a.post('/payroll/employees', { employeeCode: 'A1', firstName: 'Ann', lastName: 'A', hireDate: '2024-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: '1000000', currency: 'KHR', effectiveFrom: '2024-01-01' } })).body.data.id;
  for (const [k, v] of Object.entries(A)) expect(v, k).toBeTruthy();
});
afterAll(async () => ctx.close());

const denied = (status: number) => expect([403, 404, 422]).toContain(status);

describe('tenant isolation', () => {
  it('cannot read another tenant’s records by id', async () => {
    for (const path of [`/products/${A.product}`, `/finance/purchases/${A.purchase}`, `/finance/expenses/${A.expense}`, `/sales/${A.sale}`, `/payroll/employees/${A.employee}`, `/finance/suppliers/${A.supplier}`]) {
      const r = await b.get(path);
      expect(r.status, path).toBe(404);
    }
  });

  it('cannot change or act on another tenant’s records', async () => {
    const attempts: [string, string, unknown][] = [
      ['PATCH', `/products/${A.product}`, { name: 'hijacked' }],
      ['POST', `/finance/purchases/${A.purchase}/post`, {}],
      ['POST', `/finance/expenses/${A.expense}/decision`, { decision: 'approve' }],
      ['POST', `/sales/${A.sale}/void`, { reason: 'x' }],
      ['DELETE', `/categories/${A.category}`, undefined],
    ];
    for (const [m, path, body] of attempts) {
      const r = await b.request(m, path, body);
      denied(r.status);
    }
    expect((await a.get(`/products/${A.product}`)).body.data.name).toBe('A Cola');
    expect((await a.get(`/finance/expenses/${A.expense}`)).body.data.status).not.toBe('approved');
  });

  it('cannot reference another tenant’s ids inside request bodies', async () => {
    const bSupplier = (await b.post('/finance/suppliers', { name: 'B Supplier' })).body.data.id;
    const bProduct = (await b.post('/products', { name: 'B Tea', sku: 'B-TEA', sellingPrice: '1000', initialStock: '5' })).body.data.id;
    const attempts: [string, unknown][] = [
      ['/products', { name: 'X', sku: 'X1', sellingPrice: '1', categoryId: A.category }],
      ['/sales', { lines: [{ productId: A.product, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] }],
      ['/stock/operations', { type: 'receipt', reason: 'delivery', lines: [{ productId: A.product, quantity: '2' }] }],
      ['/finance/purchases', { supplierId: A.supplier, purchaseDate: today(), lines: [{ productId: bProduct, quantity: '1', unitCost: '1' }] }],
      ['/finance/purchases', { supplierId: bSupplier, purchaseDate: today(), lines: [{ productId: A.product, quantity: '1', unitCost: '1' }] }],
      ['/finance/expenses', { categoryId: A.expenseCategory, expenseDate: today(), description: 'x', amount: '1' }],
      ['/finance/journals', { entryDate: today(), description: 'x', lines: [{ accountId: A.account, debit: '1' }, { accountId: A.equity, credit: '1' }] }],
      ['/finance/cash-transactions', { transactionType: 'receipt', cashAccountId: A.cashAccount, counterAccountId: A.equity, transactionDate: today(), amount: '1', description: 'x' }],
      ['/payroll/loans', { employeeId: A.employee, loanType: 'advance', principal: '1', installmentAmount: '1', disbursedDate: today(), cashAccountId: A.cashAccount }],
    ];
    for (const [path, body] of attempts) {
      const r = await b.post(path, body);
      // "Not found", never "forbidden": a foreign id must not even be confirmed to exist.
      expect(r.status, `${path} ${JSON.stringify(body).slice(0, 80)}`).toBe(404);
      expect(r.body.error.message, path).toMatch(/not found/);
    }
    // Tenant A's stock is untouched (10 − 1 sold).
    const inv = (await a.get(`/products/${A.product}`)).body.data;
    expect(inv.balances.reduce((sum: number, x: { quantity: string }) => sum + Number(x.quantity), 0)).toBe(9);
  });

  it('cannot see another tenant’s data in lists, reports or exports', async () => {
    const lists = ['/products', '/sales', '/finance/purchases', '/finance/expenses', '/finance/suppliers', '/payroll/employees', '/finance/journals', '/audit-logs'];
    for (const path of lists) {
      const r = await b.get(path);
      expect(r.status, path).toBe(200);
      expect(JSON.stringify(r.body), path).not.toMatch(/A Cola|A Supplier|A rent|Tenant A/);
    }
  });
});
