import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
async function journalFor(c: Client, sourceType: string) {
  const list = await c.get(`/finance/journals?sourceType=${sourceType}`);
  return Promise.all(list.body.data.map((j: any) => c.get(`/finance/journals/${j.id}`).then((r) => r.body.data)));
}
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));

describe('Scenario D — accounting for sales', () => {
  let owner: Client;
  let productId: string;

  it('a Free business has no ledger', async () => {
    owner = await ctx.registerBusiness({ businessName: 'Ledger Mart' });
    const res = await owner.get('/finance/accounts');
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('FEATURE_LOCKED');
    // Sales made before Finance never create journals.
    const p = (await owner.post('/products', { name: 'Pre', sku: 'PRE', sellingPrice: '1000', initialStock: '5' })).body.data;
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })).status).toBe(201);
  });

  it('activating Finance seeds the chart of accounts, mappings and Cambodia tax codes', async () => {
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    const accounts = (await owner.get('/finance/accounts')).body.data;
    expect(accounts.find((a: any) => a.code === '4100').name).toBe('Sales revenue');
    const mappings = (await owner.get('/finance/account-mappings')).body.data;
    expect(mappings.length).toBeGreaterThanOrEqual(27);
    const tax = (await owner.get('/finance/tax')).body.data;
    expect(tax.codes.find((c: any) => c.code === 'VAT10').currentRate).toBe('10.000000');
    expect(tax.salarySchemes.find((s: any) => s.code === 'SAL-RES').brackets).toHaveLength(5);
    expect(await journalFor(owner, 'sale')).toHaveLength(0);
  });

  it('opening stock at cost posts Dr Inventory / Cr Opening balance equity', async () => {
    productId = (await owner.post('/products', { name: 'Cola', sku: 'COLA', sellingPrice: '2500' })).body.data.id;
    const op = await owner.post('/stock/operations', { type: 'opening', reason: 'Opening stock', lines: [{ productId, quantity: '10', unitCost: '1000' }] });
    expect(op.status).toBe(201);
    const [entry] = await journalFor(owner, 'stock_operation');
    expect(byAccount(entry)).toEqual({ '1300': 10000, '3900': -10000 });
  });

  it('a VAT sale posts cash, revenue, output VAT, COGS and inventory — balanced', async () => {
    const vat10 = (await owner.get('/finance/tax')).body.data.codes.find((c: any) => c.code === 'VAT10');
    const prof = await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000001', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id });
    expect(prof.status).toBe(200);
    const quote = await owner.post('/sales/quote', { lines: [{ productId, quantity: '3' }] });
    expect(quote.body.data).toMatchObject({ total: '8250.0000', taxTotal: '750.0000' });
    const sale = await owner.post('/sales', { lines: [{ productId, quantity: '3' }], payments: [{ method: 'cash', amount: '10000' }] });
    expect(sale.status).toBe(201);
    expect(sale.body.data.lines[0].costTotal).toBe('3000.0000');
    const [entry] = await journalFor(owner, 'sale');
    // Change of 1,750 ៛ is handed back as 1,800 ៛ (no riel coins below 100): the 50 ៛ given away is cash short.
    expect(sale.body.data.change).toMatchObject([{ currency: 'KHR', amount: '1800.0000' }]);
    expect(byAccount(entry)).toEqual({ '1110': 8200, '6900': 50, '4100': -7500, '2210': -750, '5100': 3000, '1300': -3000 });
    expect(entry.totalDebit).toBe(entry.totalCredit);
    expect(entry.entryDate).toBe(today());
  });

  it('void reverses the entry; refunds post returns, VAT and restocked cost', async () => {
    const s2 = (await owner.post('/sales', { lines: [{ productId, quantity: '2' }], payments: [{ method: 'card', amount: '5500' }] })).body.data;
    expect((await owner.post(`/sales/${s2.id}/void`, { reason: 'Wrong item' })).status).toBe(200);
    const reversals = (await owner.get('/finance/journals?search=Void')).body.data;
    expect(reversals).toHaveLength(1);
    const rev = (await owner.get(`/finance/journals/${reversals[0].id}`)).body.data;
    expect(byAccount(rev)).toEqual({ '1130': -5500, '4100': 5000, '2210': 500, '5100': -2000, '1300': 2000 });

    const s3 = (await owner.post('/sales', { lines: [{ productId, quantity: '2' }], payments: [{ method: 'cash', amount: '5500' }] })).body.data;
    const r = await owner.post(`/sales/${s3.id}/refunds`, { reason: 'Damaged', restock: true, method: 'cash', lines: [{ saleLineId: s3.lines[0].id, quantity: '1' }] });
    expect(r.status).toBe(201);
    const [refundEntry] = await journalFor(owner, 'refund');
    expect(byAccount(refundEntry)).toEqual({ '4110': 2500, '2210': 250, '1110': -2750, '1300': 1000, '5100': -1000 });
  });

  it('trial balance balances and the inventory account equals stock value', async () => {
    const tb = (await owner.get('/finance/trial-balance')).body.data;
    expect(tb.balanced).toBe(true);
    const inv = tb.rows.find((r: any) => r.code === '1300');
    const stock = (await owner.get('/stock/summary')).body.data;
    expect(Number(inv.closingDebit)).toBe(Number(stock.totalValue)); // 10000 - 3000 - 2000 + 2000 + 1000... = 6000
    expect(Number(stock.totalValue)).toBe(6000);
    const ledger = (await owner.get(`/finance/ledger?accountId=${inv.accountId}&from=2000-01-01`)).body.data;
    expect(ledger.closingBalance).toBe('6000.0000');
  });

  it('manual journals must balance, and posted entries can only be reversed', async () => {
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const cash = accounts.find((a: any) => a.code === '1110').id;
    const capital = accounts.find((a: any) => a.code === '3100').id;
    const header = accounts.find((a: any) => a.code === '1000').id;
    const bad = await owner.post('/finance/journals', { entryDate: today(), description: 'Owner capital', lines: [{ accountId: cash, debit: '100000' }, { accountId: capital, credit: '90000' }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('UNBALANCED_JOURNAL');
    const toHeader = await owner.post('/finance/journals', { entryDate: today(), description: 'x', lines: [{ accountId: header, debit: '1' }, { accountId: capital, credit: '1' }] });
    expect(toHeader.status).toBe(422);
    const good = await owner.post('/finance/journals', { entryDate: today(), description: 'Owner capital injection', lines: [{ accountId: cash, debit: '100000' }, { accountId: capital, credit: '100000' }] });
    expect(good.status).toBe(201);
    const rev = await owner.post(`/finance/journals/${good.body.data.id}/reverse`, { reason: 'Entered twice' });
    expect(rev.status).toBe(201);
    expect((await owner.post(`/finance/journals/${good.body.data.id}/reverse`, { reason: 'again' })).status).toBe(422);
    expect((await owner.get('/finance/trial-balance')).body.data.balanced).toBe(true);
  });

  // Audit F-04: this test used to assert "no new postings" during a lapse, which left the ledger
  // permanently missing those sales. People stay read-only; the system keeps the books complete.
  it('read-only after Finance lapses: history visible, no manual postings, operational sales still recorded', async () => {
    const admin = await ctx.registerBusiness({ email: `fin-admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const sub = (await owner.get('/subscription')).body.data.entitlements.subscriptions.find((s: any) => s.planCode === 'business');
    expect((await admin.patch(`/platform/organizations/${owner.orgId}/subscriptions/${sub.id}`, { status: 'expired', note: 'Trial ended' })).status).toBe(200);
    expect((await owner.get('/finance/journals')).status).toBe(200);
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const post = await owner.post('/finance/journals', { entryDate: today(), description: 'x', lines: [{ accountId: accounts[2].id, debit: '1' }, { accountId: accounts[3].id, credit: '1' }] });
    expect(post.status).toBe(402);
    expect(post.body.error.code).toBe('FEATURE_READ_ONLY');
    const before = (await owner.get('/finance/journals')).body.meta.total;
    expect((await owner.post('/sales', { lines: [{ productId, quantity: '1' }], payments: [{ method: 'cash', amount: '2750' }] })).status).toBe(201);
    const after = (await owner.get('/finance/journals')).body;
    expect(after.meta.total).toBe(before + 1);
    expect(after.data[0].sourceType).toBe('sale');
  });
});
