/**
 * Regression test for audit finding F-10: AR/AP aging is computed as of the requested date from
 * the ledger, includes opening balances and manual journals with a party, and reconciles to the
 * control accounts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@bms/shared';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const account = (accounts: any[], code: string) => accounts.find((a) => a.code === code).id;
const num = (row: any) => Object.fromEntries(['current', 'd1_30', 'd31_60', 'd61_90', 'over_90', 'total'].map((k) => [k, Number(row[k])]));

async function controlBalance(owner: Client, code: string, asOf: string) {
  const tb = (await owner.get(`/finance/trial-balance?from=${addDays(asOf, -3650)}&to=${asOf}`)).body.data;
  const r = tb.rows.find((x: any) => x.code === code);
  return r ? Number(r.closingDebit) - Number(r.closingCredit) : 0;
}

describe('F-10 aging from the ledger, as of a date', () => {
  it('receivables: includes manual party journals, ignores later activity, and totals to account 1200', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const customer = (await owner.post('/finance/customers', { name: 'Dara' })).body.data;
    const old = addDays(today(), -45);
    // A receivable recorded by manual journal 45 days ago (the old aging never showed these).
    expect((await owner.post('/finance/journals', { entryDate: old, description: 'Service invoice', lines: [{ accountId: account(accounts, '1200'), debit: '30000', partyType: 'customer', partyId: customer.id }, { accountId: account(accounts, '4900'), credit: '30000' }] })).status).toBe(201);
    const p = (await owner.post('/products', { name: 'TV', sku: 'TV', sellingPrice: '100000', initialStock: '3' })).body.data;
    const sale = (await owner.post('/sales', { customerId: customer.id, lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    expect((await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId: cash.id, amount: '40000' })).status).toBe(201);

    // As of yesterday: only the 30,000, 44 days overdue. Today's sale and payment are ignored.
    const yesterday = addDays(today(), -1);
    const before = (await owner.get(`/finance/reports/receivables-aging?asOf=${yesterday}`)).body.data;
    expect(before.map((r: any) => [r.customer, num(r)])).toEqual([['Dara', { current: 0, d1_30: 0, d31_60: 30000, d61_90: 0, over_90: 0, total: 30000 }]]);
    expect(await controlBalance(owner, '1200', yesterday)).toBe(30000);

    // Today: 130,000 charged − 40,000 paid = 90,000; the payment settles the oldest charge first.
    const now = (await owner.get(`/finance/reports/receivables-aging?asOf=${today()}`)).body.data;
    expect(now.map((r: any) => [r.customer, num(r)])).toEqual([['Dara', { current: 90000, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0, total: 90000 }]]);
    expect(await controlBalance(owner, '1200', today())).toBe(90000);
  });

  it('payables: includes manual supplier journals and unassigned lines, totals to account 2100', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const supplier = (await owner.post('/finance/suppliers', { name: 'Angkor Supply' })).body.data;
    const tenDays = addDays(today(), -10);
    await owner.post('/finance/journals', { entryDate: tenDays, description: 'Bill', lines: [{ accountId: account(accounts, '6800'), debit: '20000' }, { accountId: account(accounts, '2100'), credit: '20000', partyType: 'supplier', partyId: supplier.id }] });
    await owner.post('/finance/journals', { entryDate: today(), description: 'Unassigned bill', lines: [{ accountId: account(accounts, '6800'), debit: '5000' }, { accountId: account(accounts, '2100'), credit: '5000' }] });
    const rows = (await owner.get(`/finance/reports/payables-aging?asOf=${today()}`)).body.data;
    expect(rows.map((r: any) => [r.supplier, num(r)])).toEqual([
      ['Angkor Supply', { current: 0, d1_30: 20000, d31_60: 0, d61_90: 0, over_90: 0, total: 20000 }],
      ['No supplier', { current: 5000, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0, total: 5000 }],
    ]);
    expect(-(await controlBalance(owner, '2100', today()))).toBe(rows.reduce((s: number, r: any) => s + Number(r.total), 0));
  });

});

describe('Phase 8 aging allocation policies', () => {
  it('receivables: FIFO stays the default; explicit allocation settles the sale a payment was recorded against; both total to account 1200', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const customer = (await owner.post('/finance/customers', { name: 'Sokha' })).body.data;
    await owner.post('/finance/journals', { entryDate: addDays(today(), -45), description: 'Old invoice', lines: [{ accountId: account(accounts, '1200'), debit: '30000', partyType: 'customer', partyId: customer.id }, { accountId: account(accounts, '4200'), credit: '30000' }] });
    const p = (await owner.post('/products', { name: 'Radio', sku: 'RADIO', sellingPrice: '100000', initialStock: '3' })).body.data;
    const sale = (await owner.post('/sales', { customerId: customer.id, lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    expect((await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId: cash.id, amount: '40000' })).status).toBe(201);

    const fifo = (await owner.get(`/finance/reports/receivables-aging?asOf=${today()}`)).body.data;
    expect(fifo.map(num)).toEqual([{ current: 90000, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0, total: 90000 }]);
    const explicit = (await owner.get(`/finance/reports/receivables-aging?asOf=${today()}&allocation=explicit`)).body.data;
    expect(explicit.map(num)).toEqual([{ current: 60000, d1_30: 0, d31_60: 30000, d61_90: 0, over_90: 0, total: 90000 }]);
    expect(await controlBalance(owner, '1200', today())).toBe(90000);
    // As of a past date, the explicit report also ignores later documents and payments.
    const past = (await owner.get(`/finance/reports/receivables-aging?asOf=${addDays(today(), -1)}&allocation=explicit`)).body.data;
    expect(past.map(num)).toEqual([{ current: 0, d1_30: 0, d31_60: 30000, d61_90: 0, over_90: 0, total: 30000 }]);
    expect((await owner.get(`/finance/reports/receivables-aging?allocation=lifo`)).status).toBe(422);
  });

  it('payables: a bill payment settles its own expense under explicit allocation; FIFO would settle the oldest; totals equal account 2100', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const supplier = (await owner.post('/finance/suppliers', { name: 'Mekong Paper' })).body.data;
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const old = addDays(today(), -40);
    const mk = async (date: string, amount: string) => {
      const e = (await owner.post('/finance/expenses', { categoryId: cats[0].id, supplierId: supplier.id, expenseDate: date, dueDate: date, description: `Paper ${amount}`, amount })).body.data;
      expect((await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'approve' })).status).toBe(200);
      return e;
    };
    await mk(old, '50000');
    const recent = await mk(today(), '30000');
    expect((await owner.post(`/finance/expenses/${recent.id}/payments`, { paymentDate: today(), cashAccountId: cash.id, amount: '30000' })).status).toBe(200);

    const fifo = (await owner.get(`/finance/reports/payables-aging?asOf=${today()}`)).body.data;
    expect(fifo.map(num)).toEqual([{ current: 30000, d1_30: 0, d31_60: 20000, d61_90: 0, over_90: 0, total: 50000 }]);
    const explicit = (await owner.get(`/finance/reports/payables-aging?asOf=${today()}&allocation=explicit`)).body.data;
    expect(explicit.map(num)).toEqual([{ current: 0, d1_30: 0, d31_60: 50000, d61_90: 0, over_90: 0, total: 50000 }]);
    expect(-(await controlBalance(owner, '2100', today()))).toBe(50000);
  });
});
