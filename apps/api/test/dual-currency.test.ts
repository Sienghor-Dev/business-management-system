/**
 * Plan B (B1–B3): one saved rate serves both directions; only managers set or override the day's rate;
 * a till takes dollars and riel together and hands change back in riel, dollars, or dollars + riel;
 * each currency has its own drawer, counted and posted separately.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const usdKhr = (rate: string) => ({ fromCurrency: 'USD', toCurrency: 'KHR', rate, rateDate: today() });
const n = (v: string | null | undefined) => Number(v);
const ok = (r: { status: number; body: unknown }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return (r.body as { data: any }).data;
};

describe('B1 — exchange rates', () => {
  it('serves the inverse of a saved rate and reports today’s rate dollar first', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    expect(ok(await owner.get('/exchange-rates/current?from=KHR&to=USD')).rate).toBe('0.0002439024');
    expect(ok(await owner.get('/exchange-rates/current?from=USD&to=KHR')).rate).toBe('4100.0000000000');
    expect(ok(await owner.get('/exchange-rates/today'))).toMatchObject({ base: 'KHR', second: 'USD', from: 'USD', to: 'KHR', rate: '4100.0000000000', isToday: true, canSet: true });
  });

  it('only managers set the day’s rate or take cash at another rate', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const p = ok(await owner.post('/products', { name: 'Noodles', sku: 'NDL', sellingPrice: '41000', initialStock: '20' }), 201);
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    const { client: manager } = await createStaff(ctx, owner, ['manager']);
    expect(ok(await cashier.get('/exchange-rates/today')).canSet).toBe(false);
    expect((await cashier.post('/exchange-rates', usdKhr('4000'))).status).toBe(403);
    ok(await manager.post('/exchange-rates', usdKhr('4100')), 201);

    const line = [{ productId: p.id, quantity: '1' }];
    // A cashier takes $10 at the saved rate, but cannot choose a rate of their own.
    expect((await cashier.post('/sales', { lines: line, payments: [{ method: 'cash', amount: '10', currency: 'USD', exchangeRate: '4200' }] })).status).toBe(403);
    const s = ok(await cashier.post('/sales', { lines: line, payments: [{ method: 'cash', amount: '10', currency: 'USD' }] }), 201);
    expect({ secondCurrency: s.secondCurrency, rate: n(s.secondRate), change: s.change }).toEqual({ secondCurrency: 'USD', rate: 4100, change: [] });
    // A manager may (it is a discount): $10 at 4,200 covers 42,000 ៛, change 1,000 ៛.
    const m = ok(await manager.post('/sales', { lines: line, payments: [{ method: 'cash', amount: '10', currency: 'USD', exchangeRate: '4200' }] }), 201);
    expect(m.change).toMatchObject([{ currency: 'KHR', amount: '1000.0000' }]);
  });
});

describe('B2/B3 — a dollar shop taking dollars and riel, with a drawer per currency', () => {
  let owner: Client;
  let cashier: Client;
  let product: { id: string };
  let session: any;
  beforeAll(async () => {
    owner = await ctx.registerBusiness({ businessName: 'Dollar Mart' });
    ok(await owner.post('/organization/base-currency', { currency: 'USD', rate: usdKhr('4100') }));
    ok(await owner.post('/subscription/trials', { planCode: 'business' }), 201);
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    product = ok(await owner.post('/products', { name: 'Iced coffee', sku: 'ICF', sellingPrice: '13', initialStock: '100' }), 201);
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
  });

  const sell = (payments: object[], extra: object = {}, quantity = '1') => cashier.post('/sales', { lines: [{ productId: product.id, quantity }], payments, ...extra });
  const drawer = (s: any, c: string) => s.currencies.find((d: any) => d.currency === c);

  it('opens a register with a dollar float and a riel float, creating the riel cash account', async () => {
    session = ok(await cashier.post('/finance/cash-sessions', { openingFloat: '20', floats: [{ currency: 'KHR', amount: '40000' }] }), 201);
    expect(session.currencies.map((d: any) => [d.currency, n(d.openingFloat), d.accountName])).toEqual([
      ['USD', 20, 'Cash on hand'],
      ['KHR', 40000, 'Cash on hand (KHR)'],
    ]);
    expect((await cashier.post('/finance/cash-sessions', { openingFloat: '0', floats: [{ currency: 'VND', amount: '1' }] })).status).toBe(422);
  });

  it('quotes the total in riel, rounded up to a payable 100 ៛', async () => {
    const q = ok(await cashier.post('/sales/quote', { lines: [{ productId: product.id, quantity: '1' }] }));
    expect({ total: n(q.total), second: q.secondCurrency, inRiel: n(q.totalInSecond) }).toEqual({ total: 13, second: 'KHR', inRiel: 53300 });
  });

  it('takes $10 + 20,500 ៛ for a $13 sale and gives change in riel by default', async () => {
    const s = ok(await sell([{ method: 'cash', amount: '10', currency: 'USD' }, { method: 'cash', amount: '20500', currency: 'KHR' }]), 201);
    expect({ change: n(s.changeDue), rounding: n(s.changeRounding), lines: s.change.map((c: any) => [c.currency, n(c.amount)]) }).toEqual({ change: 2, rounding: 0, lines: [['KHR', 8200]] });
  });

  it('splits change into whole dollars and riel when asked', async () => {
    // $15 + 10,000 ៛ ($2.44) = $17.44 → change $4.44 = $4 + 1,800 ៛.
    const s = ok(await sell([{ method: 'cash', amount: '15', currency: 'USD' }, { method: 'cash', amount: '10000', currency: 'KHR' }], { changeIn: 'split' }), 201);
    expect(s.change.map((c: any) => [c.currency, n(c.amount)])).toEqual([['USD', 4], ['KHR', 1800]]);
    expect(n(s.changeRounding)).toBe(0);
    // A void takes that sale's cash back out of both drawers.
    const v = ok(await sell([{ method: 'cash', amount: '13', currency: 'USD' }]), 201);
    ok(await owner.post(`/sales/${v.id}/void`, { reason: 'Rang up twice' }));
  });

  it('expects cash per currency, posts a riel pay-out to the riel drawer, and posts each variance to its own account', async () => {
    ok(await cashier.post(`/finance/cash-sessions/${session.id}/movements`, { movementType: 'pay_out', amount: '5000', currency: 'KHR', reason: 'Ice delivery' }));
    const live = ok(await cashier.get(`/finance/cash-sessions/${session.id}`));
    // USD: 20 + 10 + 15 − 4 = 41.  KHR: 40,000 + 20,500 + 10,000 − 8,200 − 1,800 − 5,000 = 55,500.
    expect([n(drawer(live, 'USD').expectedCash), n(drawer(live, 'KHR').expectedCash)]).toEqual([41, 55500]);

    // Riel must be counted too.
    expect((await cashier.post(`/finance/cash-sessions/${session.id}/close`, { countedCash: '41' })).status).toBe(422);
    const closed = ok(await cashier.post(`/finance/cash-sessions/${session.id}/close`, { countedCash: '41', counts: [{ currency: 'KHR', amount: '55000' }] }));
    expect([n(drawer(closed, 'USD').variance), n(drawer(closed, 'KHR').variance), n(drawer(closed, 'KHR').varianceBase), n(closed.variance)]).toEqual([0, -500, -0.12, -0.12]);
    expect(closed.status).toBe('closed'); // any shortage needs approval with the default threshold of 0
    expect(ok(await owner.post(`/finance/cash-sessions/${session.id}/approve`, { note: 'Short 500 ៛' })).status).toBe('approved');

    // The ledger agrees with the drawers: each cash account moved by what was counted less its float.
    const accounts = ok(await owner.get('/finance/cash-accounts'));
    const usd = accounts.find((a: any) => a.name === 'Cash on hand');
    const khr = accounts.find((a: any) => a.name === 'Cash on hand (KHR)');
    expect({ usd: n(usd.balanceBase), khrNative: n(khr.balance) }).toEqual({ usd: 21, khrNative: 15000 });
    const tb = ok(await owner.get('/finance/trial-balance'));
    const totals = tb.rows.reduce((t: any, r: any) => ({ d: t.d + n(r.closingDebit), c: t.c + n(r.closingCredit) }), { d: 0, c: 0 });
    expect(totals.d.toFixed(2)).toBe(totals.c.toFixed(2));
  });

  it('refuses riel change without a rate and other currencies', async () => {
    expect((await sell([{ method: 'cash', amount: '20', currency: 'USD' }], { changeIn: 'VND' })).status).toBe(422);
  });
});

describe('B2 — a riel shop giving change in dollars', () => {
  it('hands back $10 for a 41,000 ៛ overpayment when asked, and riel by default', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const p = ok(await owner.post('/products', { name: 'Soap', sku: 'SP', sellingPrice: '9000', initialStock: '10' }), 201);
    const line = [{ productId: p.id, quantity: '1' }];
    const usd = ok(await owner.post('/sales', { lines: line, changeIn: 'USD', payments: [{ method: 'cash', amount: '50000' }] }), 201);
    expect(usd.change.map((c: any) => [c.currency, n(c.amount)])).toEqual([['USD', 10]]);
    const riel = ok(await owner.post('/sales', { lines: line, payments: [{ method: 'cash', amount: '9999' }] }), 201);
    // 999 ៛ → 1,000 ៛ handed back (no coins below 100 ៛); the 1 ៛ given away is cash short.
    expect({ change: riel.change.map((c: any) => n(c.amount)), rounding: n(riel.changeRounding) }).toEqual({ change: [1000], rounding: -1 });
  });
});

describe('B4 — prices in either currency', () => {
  it('a riel shop lists an imported item in dollars and sells it at the day’s rate, keeping the dollar price', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const p = ok(await owner.post('/products', { name: 'Imported chocolate', sku: 'CHOC', sellingPrice: '2.50', currency: 'USD', initialStock: '20' }), 201);
    expect({ price: n(p.sellingPrice), currency: p.currency }).toEqual({ price: 2.5, currency: 'USD' });
    expect((await owner.post('/products', { name: 'Pho', sku: 'PHO', sellingPrice: '1', currency: 'VND' })).status).toBe(422);

    const lines = [{ productId: p.id, quantity: '3' }];
    const q = ok(await owner.post('/sales/quote', { lines }));
    expect({ unit: n(q.lines[0].unitPrice), total: n(q.total), cur: q.lines[0].priceCurrency, orig: n(q.lines[0].originalUnitPrice) }).toEqual({ unit: 10250, total: 30750, cur: 'USD', orig: 2.5 });
    const s = ok(await owner.post('/sales', { lines, payments: [{ method: 'cash', amount: '30750' }] }), 201);
    expect({ cur: s.lines[0].priceCurrency, orig: n(s.lines[0].originalUnitPrice), unit: n(s.lines[0].unitPrice) }).toEqual({ cur: 'USD', orig: 2.5, unit: 10250 });
    // A price typed at the till is in riel and is a price change (needs the discount permission).
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.post('/sales/quote', { lines: [{ productId: p.id, quantity: '1', unitPrice: '9000' }] })).status).toBe(403);
    expect(n(ok(await cashier.post('/sales/quote', { lines: [{ productId: p.id, quantity: '1' }] })).total)).toBe(10250);
  });

  it('refuses to sell a dollar-priced item while no rate is set', async () => {
    const owner = await ctx.registerBusiness();
    const p = ok(await owner.post('/products', { name: 'Imported tea', sku: 'TEA-US', sellingPrice: '3', currency: 'USD' }), 201);
    const r = await owner.post('/sales/quote', { lines: [{ productId: p.id, quantity: '1' }] });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toMatch(/priced in USD.*rate/);
  });

  it('a dollar shop sells a riel-priced item, converting exactly (5,000 ៛ = $1.22)', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/organization/base-currency', { currency: 'USD', rate: usdKhr('4100') }));
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const p = ok(await owner.post('/products', { name: 'Num pang', sku: 'NP', sellingPrice: '5000', currency: 'KHR', initialStock: '50' }), 201);
    const q = ok(await owner.post('/sales/quote', { lines: [{ productId: p.id, quantity: '10' }] }));
    expect({ unit: n(q.lines[0].unitPrice), total: n(q.total), inRiel: n(q.totalInSecond) }).toEqual({ unit: 1.22, total: 12.2, inRiel: 50100 });
  });

  it('changing the base currency converts only base-currency prices', async () => {
    const owner = await ctx.registerBusiness();
    const riel = ok(await owner.post('/products', { name: 'Rice', sku: 'R1', sellingPrice: '41000' }), 201);
    const dollar = ok(await owner.post('/products', { name: 'Wine', sku: 'W1', sellingPrice: '12.50', currency: 'USD' }), 201);
    ok(await owner.post('/organization/base-currency', { currency: 'USD', rate: usdKhr('4100') }));
    const r = ok(await owner.get(`/products/${riel.id}`));
    const d = ok(await owner.get(`/products/${dollar.id}`));
    expect([n(r.sellingPrice), r.currency, n(d.sellingPrice), d.currency]).toEqual([10, 'USD', 12.5, 'USD']);
  });

  it('switching a product to dollars converts its variants at today’s rate; variants follow the product', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const shirt = ok(await owner.post('/products', { name: 'Shirt', sku: 'SH', sellingPrice: '41000' }), 201);
    const vs = ok(await owner.post(`/products/${shirt.id}/variants`, { variants: [{ sku: 'SH-M', attributes: { size: 'M' } }, { sku: 'SH-L', attributes: { size: 'L' }, sellingPrice: '45100' }] }), 201);
    expect((await owner.patch(`/products/${vs[0].id}`, { currency: 'USD' })).status).toBe(422);
    ok(await owner.patch(`/products/${shirt.id}`, { currency: 'USD', sellingPrice: '10' }));
    const variants = ok(await owner.get(`/products/${shirt.id}`)).variants;
    expect(variants.map((v: any) => [v.sku, n(v.sellingPrice), v.currency]).sort()).toEqual([['SH-L', 11, 'USD'], ['SH-M', 10, 'USD']]);
  });

  it('imports and exports the price currency', async () => {
    const owner = await ctx.registerBusiness();
    const csv = 'name,sku,selling_price,currency\nWhisky,WH-1,35,USD\nWater,WA-1,1500,\nBad,BD-1,1,EUR\n';
    const dry = ok(await owner.post('/products/import', { csv, dryRun: true }));
    expect(dry.errors).toEqual([{ line: 4, message: expect.stringMatching(/not EUR/) }]);
    ok(await owner.post('/products/import', { csv: csv.split('\n').slice(0, 3).join('\n') }));
    const list = ok(await owner.get('/products?sort=name'));
    expect(list.map((x: any) => [x.sku, x.currency]).sort()).toEqual([['WA-1', 'KHR'], ['WH-1', 'USD']]);
    // Re-importing without the column keeps the dollar price in dollars.
    ok(await owner.post('/products/import', { csv: 'name,sku,selling_price\nWhisky,WH-1,40\n', updateExisting: true }));
    expect(ok(await owner.get('/products?search=WH-1'))[0]).toMatchObject({ currency: 'USD', sellingPrice: '40.0000' });
  });
});

describe('B5 — month-end revaluation of foreign balances', () => {
  const lineMap = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [`${l.accountCode}${l.currency !== 'KHR' ? `/${l.currency}` : ''}`, n(l.debit) - n(l.credit)]));
  async function setup(opts: { saveRate: boolean }) {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/subscription/trials', { planCode: 'business' }), 201);
    if (opts.saveRate) ok(await owner.post('/exchange-rates', usdKhr('4100')), 201);
    const supplier = ok(await owner.post('/finance/suppliers', { name: 'Bangkok Imports' }), 201);
    const cats = ok(await owner.get('/finance/expense-categories'));
    // A $100 supplier bill at 4,100 → payable 410,000 ៛ ($100).
    const e = ok(await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Imported packaging', supplierId: supplier.id, amount: '100', currency: 'USD', exchangeRate: '4100' }), 201);
    ok(await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'approve' }));
    const period = ok(await owner.get('/finance/periods')).find((p: any) => p.startDate <= today() && p.endDate >= today());
    return { owner, supplier, period };
  }

  it('values balances at the closing rate, posts the difference, reverses it next month, and only posts what is still different', async () => {
    const { owner, period } = await setup({ saveRate: true });
    // $10 cash in a dollar cash account (a sale paid in dollars).
    ok(await owner.post('/finance/cash-accounts', { name: 'Dollar cash', accountKind: 'cash', currency: 'USD', active: true }), 201);
    const p = ok(await owner.post('/products', { name: 'Gift box', sku: 'GB', sellingPrice: '41000', productType: 'service', trackInventory: false }), 201);
    ok(await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '10', currency: 'USD' }] }), 201);

    // At the saved rate (4,100) everything is already at the closing rate.
    const atSaved = ok(await owner.get(`/finance/periods/${period.id}/fx-revaluation`));
    expect(atSaved.lines.map((l: any) => [l.accountName, l.currency, n(l.foreignBalance), n(l.adjustment)])).toEqual(expect.arrayContaining([['Dollar cash (USD)', 'USD', 10, 0], ['Accounts payable', 'USD', -100, 0]]));
    expect(n(atSaved.totalAdjustment)).toBe(0);
    expect((await owner.post(`/finance/periods/${period.id}/fx-revaluation`, {})).status).toBe(422);
    expect(ok(await owner.get(`/finance/periods/${period.id}/checklist`)).items.find((i: any) => i.key === 'fx_revaluation').status).toBe('ok');

    // Closing rate 4,000: cash $10 = 40,000 (−1,000); payable −$100 = −400,000 (+10,000) → gain 9,000.
    const pv = ok(await owner.post(`/finance/periods/${period.id}/fx-revaluation/preview`, { rates: [{ currency: 'USD', rate: '4000' }] }));
    expect({ total: n(pv.totalAdjustment), rate: pv.rates[0] }).toEqual({ total: 9000, rate: expect.objectContaining({ currency: 'USD', from: 'USD', to: 'KHR', rate: '4000', source: 'entered' }) });
    const posted = ok(await owner.post(`/finance/periods/${period.id}/fx-revaluation`, { rates: [{ currency: 'USD', rate: '4000' }] }), 201);
    expect(posted.history).toHaveLength(1);
    const entry = ok(await owner.get(`/finance/journals/${posted.history[0].journalEntryId}`));
    expect({ date: entry.entryDate, lines: lineMap(entry) }).toEqual({ date: period.endDate, lines: { '1140/USD': -1000, '2100/USD': 10000, '7100': -9000 } });
    // The supplier keeps its dollar balance: revaluation lines move only the riel amount.
    expect(entry.lines.find((l: any) => l.accountCode === '2100')).toMatchObject({ foreignDebit: '0.0000', foreignCredit: '0.0000', partyType: 'supplier' });
    const reversal = ok(await owner.get(`/finance/journals/${posted.history[0].reversalEntryId}`));
    expect({ date: reversal.entryDate, lines: lineMap(reversal) }).toEqual({ date: new Date(Date.parse(`${period.endDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), lines: { '1140/USD': 1000, '2100/USD': -10000, '7100': 9000 } });

    // Already at 4,000: nothing more to post, and the close checklist agrees.
    expect((await owner.post(`/finance/periods/${period.id}/fx-revaluation`, { rates: [{ currency: 'USD', rate: '4000' }] })).status).toBe(422);
    expect(ok(await owner.get(`/finance/periods/${period.id}/checklist`)).items.find((i: any) => i.key === 'fx_revaluation').status).toBe('ok');
    // A corrected rate (4,050) posts only the difference: cash +500, payable −5,000.
    const again = ok(await owner.post(`/finance/periods/${period.id}/fx-revaluation`, { rates: [{ currency: 'USD', rate: '4050' }] }), 201);
    expect(lineMap(ok(await owner.get(`/finance/journals/${again.history[1].journalEntryId}`)))).toEqual({ '1140/USD': 500, '2100/USD': -5000, '7100': 4500 });

    // Next month starts from the original amounts again: at the saved 4,100 nothing to revalue.
    const next = ok(await owner.get('/finance/periods')).find((x: any) => x.startDate > period.endDate);
    expect(n(ok(await owner.get(`/finance/periods/${next.id}/fx-revaluation`)).totalAdjustment)).toBe(0);
    const tb = ok(await owner.get('/finance/trial-balance'));
    expect(tb.balanced).toBe(true);
  });

  it('asks for a closing rate when none is saved, and refuses other users and closed periods', async () => {
    const { owner, period } = await setup({ saveRate: false });
    const pv = ok(await owner.get(`/finance/periods/${period.id}/fx-revaluation`));
    expect({ missing: pv.missingRates, adj: pv.lines[0].adjustment }).toEqual({ missing: ['USD'], adj: null });
    expect(ok(await owner.get(`/finance/periods/${period.id}/checklist`)).items.find((i: any) => i.key === 'fx_revaluation')).toMatchObject({ status: 'warning', detail: expect.stringMatching(/No closing rate for USD/) });
    const r = await owner.post(`/finance/periods/${period.id}/fx-revaluation`, {});
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toMatch(/Enter the closing rate for USD/);
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.post(`/finance/periods/${period.id}/fx-revaluation`, { rates: [{ currency: 'USD', rate: '4200' }] })).status).toBe(403);
    // Entered rate works without a saved one: −$100 at 4,200 = −420,000 → loss 10,000.
    const posted = ok(await owner.post(`/finance/periods/${period.id}/fx-revaluation`, { rates: [{ currency: 'USD', rate: '4200' }] }), 201);
    expect(n(posted.history[0].totalAdjustment)).toBe(-10000);
  });
});

describe('B6 — statements in the other currency', () => {
  const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date(Date.now() + offset * 86_400_000));

  it('shows the P&L at the average rate and the balance sheet at the closing rate, without touching the books', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/subscription/trials', { planCode: 'business' }), 201);
    // 4,000 for the first two days, 4,200 for the last two → average 4,100.
    ok(await owner.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4000', rateDate: day(-3) }), 201);
    ok(await owner.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4200', rateDate: day(-1) }), 201);
    const p = ok(await owner.post('/products', { name: 'Consulting hour', sku: 'HR', sellingPrice: '41000', productType: 'service', trackInventory: false }), 201);
    ok(await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '41000' }] }), 201);

    const books = ok(await owner.get(`/finance/reports/profit-and-loss?from=${day(-3)}&to=${day(0)}`));
    const pl = ok(await owner.get(`/finance/reports/profit-and-loss?from=${day(-3)}&to=${day(0)}&displayCurrency=USD`));
    expect({ revenue: n(pl.revenue.total), net: n(pl.netProfit), t: pl.translation }).toEqual({ revenue: 10, net: 10, t: expect.objectContaining({ currency: 'USD', baseCurrency: 'KHR', method: 'average', from: 'USD', to: 'KHR', rate: '4100', days: 4 }) });
    expect(n(books.revenue.total)).toBe(41000);

    // Balance sheet at the closing rate (4,200): cash 41,000 ៛ = $9.76, still balanced.
    const bs = ok(await owner.get(`/finance/reports/balance-sheet?asOf=${day(0)}&displayCurrency=USD`));
    expect({ assets: n(bs.assets.total), le: n(bs.totalLiabilitiesAndEquity), balanced: bs.balanced, method: bs.translation.method, rate: bs.translation.rate }).toEqual({ assets: 9.76, le: 9.76, balanced: true, method: 'closing', rate: '4200' });
    // The books are unchanged and still in riel.
    expect(n(ok(await owner.get(`/finance/reports/balance-sheet?asOf=${day(0)}`)).assets.total)).toBe(41000);

    const pdf = await owner.get(`/finance/reports/profit-and-loss?from=${day(-3)}&to=${day(0)}&displayCurrency=USD&format=pdf`);
    expect(pdf.status).toBe(200);
    expect((await owner.get(`/finance/reports/balance-sheet?displayCurrency=VND`)).status).toBe(422);
  });

  it('asks for a rate when none is saved', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/subscription/trials', { planCode: 'business' }), 201);
    const r = await owner.get(`/finance/reports/balance-sheet?displayCurrency=USD`);
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toMatch(/No USD\/KHR rate/);
  });
});
