/** Restaurant extras (Pro, tables): service charge, tips, merging bills and the floor plan (docs/plans/restaurant-extras.md). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const ok = (r: { status: number; body: any }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.data;
};
const errorOf = (r: { status: number; body: any }, status = 422) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.error.message as string;
};
const cash = (amount: string) => [{ method: 'cash', amount }];
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));

describe('restaurant extras', () => {
  let owner: Client;
  let cashier: Client;
  let latte: any;
  let tables: any[];

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    latte = ok(await owner.post('/products', { name: 'Latte', sku: 'LATTE', sellingPrice: '10000', initialStock: '100' }), 201);
  });

  it('service charge and tips are Pro settings for managers', async () => {
    expect((await owner.patch('/organization/settings', { serviceChargePercent: '10' })).status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    // VAT 10% on top of prices, so the service charge's own VAT shows.
    const vat10 = ok(await owner.get('/finance/tax')).codes.find((c: any) => c.code === 'VAT10');
    ok(await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000001', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id }));
    expect((await cashier.patch('/organization/settings', { tipsEnabled: true })).status).toBe(403);
    ok(await owner.patch('/organization/settings', { serviceChargePercent: '10', serviceChargeScope: 'bills', tipsEnabled: true }));
    const me = ok(await owner.get('/me/context'));
    expect(me.settings).toMatchObject({ serviceChargePercent: '10.000', serviceChargeScope: 'bills', tipsEnabled: true });
  });

  it('lays tables out on a floor plan without overlaps', async () => {
    ok(await owner.post('/tables/bulk', { area: 'Inside', from: 1, to: 3 }), 201);
    ok(await owner.post('/tables', { name: 'Garden', area: 'Terrace', shape: 'round', seats: 6 }), 201);
    tables = ok(await owner.get('/tables')).tables;
    const t = (name: string) => tables.find((x: any) => x.name === name);
    expect(t('Garden')).toMatchObject({ shape: 'round', seats: 6, posX: null });
    // 1 and 2 overlap on the same area: refused. On different areas the same cells are fine.
    expect(errorOf(await owner.put('/tables/layout', { tables: [{ id: t('1').id, posX: 0, posY: 0 }, { id: t('2').id, posX: 1, posY: 1 }] }))).toMatch(/overlap/);
    expect(errorOf(await owner.put('/tables/layout', { tables: [{ id: t('1').id, posX: 23, posY: 0 }] }))).toMatch(/past the edge/);
    const laid = ok(await owner.put('/tables/layout', { tables: [
      { id: t('1').id, posX: 0, posY: 0 }, { id: t('2').id, posX: 3, posY: 0, width: 4, height: 2 }, { id: t('Garden').id, posX: 0, posY: 0, shape: 'round' },
    ] }));
    expect(laid.tables.find((x: any) => x.name === '2')).toMatchObject({ posX: 3, posY: 0, width: 4, height: 2 });
    expect((await cashier.put('/tables/layout', { tables: [] })).status).toBe(403);
    // Moving a table to another area takes it off the plan.
    ok(await owner.put(`/tables/${t('1').id}`, { name: '1', area: 'Terrace' }));
    expect(ok(await owner.get('/tables')).tables.find((x: any) => x.name === '1')).toMatchObject({ area: 'Terrace', posX: null, posY: null });
    tables = ok(await owner.get('/tables')).tables;
  });

  it('adds the service charge to bills as its own line, with its VAT', async () => {
    const bill = ok(await cashier.post('/open-orders', { tableId: tables.find((x: any) => x.name === '2').id, lines: [{ productId: latte.id, quantity: '2' }] }), 201);
    const q = ok(await cashier.post('/sales/quote', { lines: [], openOrder: { id: bill.id, version: bill.version } }));
    // Items 20,000 + VAT 2,000; service charge 10% of 20,000 = 2,000 + its VAT 200.
    expect(q.serviceCharge).toEqual({ percent: '10', amount: '2000.0000' });
    expect(q.lines.map((l: any) => [l.kind, l.name, l.netAmount, l.taxAmount])).toEqual([['item', 'Latte', '20000.0000', '2000.0000'], ['service_charge', 'Service charge', '2000.0000', '200.0000']]);
    expect(q.total).toBe('24200.0000');
    // A counter sale has none unless asked for.
    expect(ok(await cashier.post('/sales/quote', { lines: [{ productId: latte.id, quantity: '1' }] })).total).toBe('11000.0000');
    expect(ok(await cashier.post('/sales/quote', { lines: [{ productId: latte.id, quantity: '1' }], serviceCharge: true })).total).toBe('12100.0000');
    // Taking it off a bill is a discount: the cashier cannot, the owner can.
    expect((await cashier.post('/sales/quote', { lines: [], openOrder: { id: bill.id, version: bill.version }, serviceCharge: false })).status).toBe(403);
    expect(ok(await owner.post('/sales/quote', { lines: [], openOrder: { id: bill.id, version: bill.version }, serviceCharge: false })).total).toBe('22000.0000');
    // The service charge is not a product anyone can list or sell.
    const listed = (await owner.get('/products?pageSize=100')).body.data.map((p: any) => p.name);
    expect(listed).toEqual(['Latte']);
    const sc = q.lines[1];
    expect(errorOf(await cashier.post('/sales/quote', { lines: [{ productId: sc.productId, quantity: '1' }] }))).toMatch(/added by the till/);
  });

  it('takes a tip on top of the total, owed to staff', async () => {
    const bill = ok(await cashier.get('/open-orders')).orders[0];
    // Tip 3,000 in cash on a 24,200 bill: 27,200 paid, the sale's own total untouched.
    const sale = ok(await cashier.post('/sales', { lines: [], openOrder: { id: bill.id, version: bill.version }, tip: '3000', payments: cash('30000') }), 201);
    expect(sale).toMatchObject({ total: '24200.0000', tipAmount: '3000.0000', amountPaid: '24200.0000', changeDue: '2800.0000' });
    expect(sale.lines.map((l: any) => l.kind)).toEqual(['item', 'service_charge']);
    const journals = ok(await owner.get('/finance/journals?sourceType=sale'));
    const entry = byAccount(ok(await owner.get(`/finance/journals/${journals[0].id}`)));
    // Cash 27,200 = revenue 22,000 (items + service charge) + VAT 2,200 + tips 3,000.
    expect(entry).toMatchObject({ '1110': 27200, '4100': -22000, '2210': -2200, '2410': -3000 });
    // Short when the tip is not covered; no tip on a sale paid later; refunds never pay out the tip.
    expect(errorOf(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: '1' }], tip: '1000', payments: cash('11000') }))).toMatch(/short/);
    const refund = ok(await owner.post(`/sales/${sale.id}/refunds`, { reason: 'Unhappy', restock: false, method: 'cash', lines: sale.lines.map((l: any) => ({ saleLineId: l.id, quantity: l.quantity })) }), 201);
    expect(refund.total).toBe('24200.0000');
    // Switched off, a tip is refused.
    ok(await owner.patch('/organization/settings', { tipsEnabled: false }));
    expect(errorOf(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: '1' }], tip: '1000', payments: cash('12000') }))).toMatch(/Tips are switched off/);
    ok(await owner.patch('/organization/settings', { tipsEnabled: true }));
  });

  it('merges one bill into another', async () => {
    const table = (name: string) => tables.find((x: any) => x.name === name).id;
    const a = ok(await cashier.post('/open-orders', { tableId: table('1'), lines: [{ productId: latte.id, quantity: '1', note: 'hot' }, { productId: latte.id, quantity: '1' }] }), 201);
    const b = ok(await cashier.post('/open-orders', { tableId: table('3'), lines: [{ productId: latte.id, quantity: '2' }] }), 201);
    // At an older version: refused.
    expect((await cashier.post(`/open-orders/${a.id}/merge`, { version: a.version + 1, intoId: b.id, intoVersion: b.version })).status).toBe(409);
    expect(errorOf(await cashier.post(`/open-orders/${a.id}/merge`, { version: a.version, intoId: a.id, intoVersion: a.version }))).toMatch(/another bill/);
    const merged = ok(await cashier.post(`/open-orders/${a.id}/merge`, { version: a.version, intoId: b.id, intoVersion: b.version }));
    expect(merged.label).toBe('Table 3');
    // The same dish on both bills becomes one line; the one with a note stays apart.
    expect(merged.lines.map((l: any) => [l.quantity, l.note])).toEqual([['3.000000', null], ['1.000000', 'hot']]);
    expect(merged.total).toBe('44000.0000');
    // The first bill is closed and its table free again.
    expect(ok(await cashier.get(`/open-orders/${a.id}`)).status).toBe('merged');
    expect((await cashier.post('/sales', { lines: [], openOrder: { id: a.id, version: a.version + 1 }, payments: cash('20000') })).status).toBe(409);
    const open = ok(await cashier.get('/open-orders')).orders.map((o: any) => o.label);
    expect(open).toEqual(['Table 3']);
    ok(await cashier.post('/open-orders', { tableId: table('1'), lines: [] }), 201);
  });
});
