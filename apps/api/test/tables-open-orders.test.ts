/** Tables and open bills (Advanced POS): docs/plans/tables-open-orders.md. */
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

describe('tables and open bills', () => {
  let owner: Client;
  let cashier: Client;
  let latte: any;
  let croissant: any;
  let size: any;
  let tables: any[];
  const table = (name: string) => tables.find((t) => t.name === name);
  const onHand = async (p: any) => ok(await owner.get('/products', { search: p.sku })).find((x: any) => x.id === p.id).onHand;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    latte = ok(await owner.post('/products', { name: 'Iced latte', sku: 'LAT-1', sellingPrice: '8000', initialStock: '50' }), 201);
    croissant = ok(await owner.post('/products', { name: 'Croissant', sku: 'CRO-1', sellingPrice: '5000', initialStock: '20' }), 201);
  });

  it('is part of the Advanced POS add-on', async () => {
    expect((await owner.get('/tables')).status).toBe(402);
    expect((await owner.post('/tables', { name: '1' })).status).toBe(402);
    expect((await owner.post('/open-orders', { name: 'Dara' })).status).toBe(402);
    // Listing bills is not locked (bills left open when the add-on ends must stay reachable): there are none.
    expect(ok(await cashier.get('/open-orders')).orders).toEqual([]);
    ok(await owner.post('/subscription/trials', { planCode: 'pos_advanced' }), 201);
    size = ok(await owner.post('/option-groups', { name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Regular', isDefault: true }, { name: 'Large', priceDelta: '2000' }] }), 201);
    ok(await owner.put(`/products/${latte.id}/option-groups`, { groupIds: [size.id] }));
  });

  it('sets up tables by area', async () => {
    expect(ok(await owner.post('/tables/bulk', { area: 'Inside', from: 1, to: 10 }), 201)).toEqual({ added: 10, skipped: 0 });
    // Names already taken are skipped.
    expect(ok(await owner.post('/tables/bulk', { area: 'Inside', from: 9, to: 12 }), 201)).toEqual({ added: 2, skipped: 2 });
    ok(await owner.post('/tables', { name: 'Bar 1', area: 'Bar' }), 201);
    expect((await owner.post('/tables', { name: 'bar 1', area: 'Bar' })).status).toBe(409);
    errorOf(await owner.post('/tables/bulk', { from: 5, to: 1 }));
    // A cashier sees the tables but cannot change them.
    expect((await cashier.post('/tables', { name: '99' })).status).toBe(403);
    tables = ok(await cashier.get('/tables')).tables;
    // Grouped by area, numbers in their natural order.
    expect(tables.map((t) => `${t.area}:${t.name}`)).toEqual(['Bar:Bar 1', ...Array.from({ length: 12 }, (_, i) => `Inside:${i + 1}`)]);
  });

  it('opens a bill on a table or under a name; one open bill per table', async () => {
    const bill = ok(await cashier.post('/open-orders', { tableId: table('1').id, lines: [{ productId: latte.id, quantity: '2', options: [size.options[1].id], note: 'less ice' }] }), 201);
    expect(bill).toMatchObject({ label: 'Table 1', status: 'open', version: 1, total: '20000.0000', itemCount: '2.000000' });
    expect(bill.lines).toEqual([expect.objectContaining({ productId: latte.id, quantity: '2.000000', options: [size.options[1].id], note: 'less ice' })]);
    expect(bill.products.map((p: any) => p.name)).toEqual(['Iced latte']);
    expect(errorOf(await cashier.post('/open-orders', { tableId: table('1').id }), 409)).toBe('This table already has an open bill');
    ok(await cashier.post('/open-orders', { name: 'Dara' }), 201);
    errorOf(await cashier.post('/open-orders', {}));
    // The items are checked as a sale would be: a required option, the discount permission.
    expect(errorOf(await cashier.post('/open-orders', { tableId: table('3').id, lines: [{ productId: latte.id, quantity: '1' }] }))).toMatch(/Choose a size/);
    expect((await cashier.post('/open-orders', { tableId: table('3').id, lines: [{ productId: croissant.id, quantity: '1', discountAmount: '500' }] })).status).toBe(403);
    const list = ok(await cashier.get('/open-orders')).orders;
    expect(list.map((o: any) => [o.label, o.total, o.itemCount])).toEqual([['Table 1', '20000.0000', '2.000000'], ['Dara', '0.0000', '0.000000']]);
    // An open bill holds no stock.
    expect(await onHand(latte)).toBe('50.000000');
  });

  it('saves the items from any device; an older copy is refused', async () => {
    const [bill] = ok(await cashier.get('/open-orders')).orders;
    const large = size.options[1].id;
    const lines = [{ productId: latte.id, quantity: '2', options: [large], note: 'less ice' }, { productId: croissant.id, quantity: '3' }];
    const saved = ok(await cashier.put(`/open-orders/${bill.id}/lines`, { version: bill.version, lines }));
    expect(saved).toMatchObject({ version: 2, total: '35000.0000', itemCount: '5.000000' });
    // A second device still on version 1 is told to reload.
    expect(errorOf(await owner.put(`/open-orders/${bill.id}/lines`, { version: 1, lines: [] }), 409)).toMatch(/changed on another device/);
    // Taking an item off is written to the audit log.
    ok(await owner.put(`/open-orders/${bill.id}/lines`, { version: 2, lines: [lines[0], { productId: croissant.id, quantity: '2' }] }));
    const log = ok(await owner.get('/audit-logs', { action: 'open_order.items_removed' }));
    expect(log[0].summary).toBe('Removed from Table 1: 1 × Croissant');
  });

  it('moves a bill to another free table', async () => {
    const [bill] = ok(await cashier.get('/open-orders')).orders;
    expect(ok(await cashier.post(`/open-orders/${bill.id}/move`, { version: bill.version, tableId: table('Bar 1').id }))).toMatchObject({ label: 'Table Bar 1', version: bill.version + 1 });
    // Not onto a table that has a bill, and not with an old copy.
    const dara = ok(await cashier.get('/open-orders')).orders.find((o: any) => o.label === 'Dara');
    expect((await cashier.post(`/open-orders/${dara.id}/move`, { version: dara.version, tableId: table('Bar 1').id })).status).toBe(409);
    expect((await cashier.post(`/open-orders/${bill.id}/move`, { version: bill.version, tableId: table('4').id })).status).toBe(409);
    ok(await cashier.post(`/open-orders/${bill.id}/move`, { version: bill.version + 1, tableId: table('4').id }));
    // Table 1 is free again; table 4 is taken.
    ok(await cashier.post('/open-orders', { tableId: table('1').id }), 201);
    expect((await cashier.post('/open-orders', { tableId: table('4').id })).status).toBe(409);
  });

  it('pays part of a bill by item, then the rest; a bill is never paid twice', async () => {
    const bill = ok(await cashier.get('/open-orders')).orders.find((o: any) => o.label === 'Table 4');
    const full = ok(await cashier.get(`/open-orders/${bill.id}`));
    const [latteLine, croissantLine] = full.lines;
    // One croissant and one of the two lattes: 5,000 + 10,000.
    const part = { id: bill.id, version: full.version, lines: [{ lineId: croissantLine.id, quantity: '1' }, { lineId: latteLine.id, quantity: '1' }] };
    expect(ok(await cashier.post('/sales/quote', { lines: [], openOrder: part })).total).toBe('15000.0000');
    const first = ok(await cashier.post('/sales', { lines: [], openOrder: part, payments: cash('15000') }), 201);
    expect(first).toMatchObject({ total: '15000.0000', openOrderId: bill.id, bill: { label: 'Table 4' } });
    // In the bill's order, with the options and the note.
    expect(first.lines.map((l: any) => [l.productName, l.quantity, l.note])).toEqual([['Iced latte', '1.000000', 'less ice'], ['Croissant', '1.000000', null]]);
    expect(first.lines[0].options).toEqual([expect.objectContaining({ optionName: 'Large' })]);
    expect(await onHand(latte)).toBe('49.000000');

    const rest = ok(await cashier.get(`/open-orders/${bill.id}`));
    expect(rest).toMatchObject({ status: 'open', total: '15000.0000', itemCount: '2.000000', paidSoFar: '15000.0000' });
    expect(rest.lines.map((l: any) => l.quantity)).toEqual(['1.000000', '1.000000']);
    // The copy from before the payment is out of date.
    expect(errorOf(await cashier.post('/sales', { lines: [], openOrder: { id: bill.id, version: full.version }, payments: cash('15000') }), 409)).toMatch(/changed on another device/);
    // Two devices pay the rest at once: one sale, and the other is told.
    const pay = () => cashier.post('/sales', { lines: [], openOrder: { id: bill.id, version: rest.version }, payments: cash('15000') });
    const results = await Promise.all([pay(), pay()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const closed = ok(await cashier.get(`/open-orders/${bill.id}`));
    expect(closed).toMatchObject({ status: 'paid', paidSoFar: '30000.0000' });
    expect(closed.sales).toHaveLength(2);
    expect(errorOf(await cashier.post('/sales', { lines: [], openOrder: { id: bill.id, version: closed.version }, payments: cash('1') }), 409)).toBe('This bill has already been paid');
    expect(ok(await cashier.get('/open-orders')).orders.map((o: any) => o.label)).not.toContain('Table 4');
    // The receipt names the table.
    expect(ok(await cashier.get(`/sales/${first.id}/receipt`)).sale.bill.label).toBe('Table 4');
  });

  it('refuses a part payment that does not match the bill', async () => {
    const bill = ok(await cashier.post('/open-orders', { name: 'Sok', lines: [{ productId: croissant.id, quantity: '2' }] }), 201);
    const line = bill.lines[0];
    errorOf(await cashier.post('/sales/quote', { lines: [], openOrder: { id: bill.id, version: bill.version, lines: [{ lineId: line.id, quantity: '3' }] } }));
    errorOf(await cashier.post('/sales/quote', { lines: [{ productId: croissant.id, quantity: '1' }], openOrder: { id: bill.id, version: bill.version } }));
    errorOf(await cashier.post('/sales/quote', { lines: [] }));
    expect(errorOf(await cashier.post('/sales/quote', { lines: [], openOrder: { id: bill.id, version: bill.version, lines: [{ lineId: crypto.randomUUID(), quantity: '1' }] } }), 409)).toMatch(/changed on another device/);
  });

  it('cancels a bill: with items, a reason is needed and managers see it', async () => {
    const bill = ok(await cashier.get('/open-orders')).orders.find((o: any) => o.label === 'Sok');
    expect(errorOf(await cashier.post(`/open-orders/${bill.id}/cancel`, { version: bill.version }))).toMatch(/Say why/);
    ok(await cashier.post(`/open-orders/${bill.id}/cancel`, { version: bill.version, reason: 'Customer left' }));
    const empty = ok(await cashier.get('/open-orders')).orders.find((o: any) => o.label === 'Dara');
    ok(await cashier.post(`/open-orders/${empty.id}/cancel`, { version: empty.version }));
    expect((await cashier.get('/open-orders/cancelled')).status).toBe(403);
    const cancelled = (await owner.get('/open-orders/cancelled')).body.data;
    expect(cancelled.map((c: any) => [c.label, c.reason, c.items.map((i: any) => `${Number(i.quantity)} × ${i.productName}`)])).toEqual([
      ['Dara', null, []],
      ['Sok', 'Customer left', ['2 × Croissant']],
    ]);
    // The cancelled bill sold nothing: only Table 4's two croissants have gone.
    expect(await onHand(croissant)).toBe('18.000000');
  });

  it('a table with an open bill cannot be deleted or turned off', async () => {
    const t1 = table('1');
    errorOf(await owner.delete(`/tables/${t1.id}`));
    errorOf(await owner.put(`/tables/${t1.id}`, { name: '1', area: 'Inside', active: false }));
    ok(await owner.put(`/tables/${table('12').id}`, { name: 'Window', area: 'Inside', active: true }));
    ok(await owner.delete(`/tables/${table('11').id}`));
    expect(ok(await owner.get('/tables')).tables.map((t: any) => t.name)).toEqual(expect.arrayContaining(['Window']));
  });

  it('bills left open when the add-on ends can still be paid or cancelled', async () => {
    const shop = await ctx.registerBusiness();
    const admin = await ctx.registerBusiness({ email: `tables-admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const sub = ok(await admin.post(`/platform/organizations/${shop.orgId}/subscriptions`, { planCode: 'pos_advanced', status: 'active', periodMonths: 1 }), 201);
    const tea = ok(await shop.post('/products', { name: 'Tea', sku: 'T-1', sellingPrice: '3000', initialStock: '10' }), 201);
    const g = ok(await shop.post('/option-groups', { name: 'Sugar', minSelect: 0, maxSelect: 1, options: [{ name: 'Extra', priceDelta: '500' }] }), 201);
    ok(await shop.put(`/products/${tea.id}/option-groups`, { groupIds: [g.id] }));
    ok(await shop.post('/tables/bulk', { from: 1, to: 2 }), 201);
    const [t] = ok(await shop.get('/tables')).tables;
    const bill = ok(await shop.post('/open-orders', { tableId: t.id, lines: [{ productId: tea.id, quantity: '2', options: [g.options[0].id], note: 'hot' }] }), 201);
    const other = ok(await shop.post('/open-orders', { name: 'Later' }), 201);
    ok(await admin.patch(`/platform/organizations/${shop.orgId}/subscriptions/${sub.id}`, { status: 'expired', note: 'Not renewed' }));

    expect((await shop.post('/open-orders', { name: 'New' })).status).toBe(402);
    expect((await shop.put(`/open-orders/${bill.id}/lines`, { version: bill.version, lines: [] })).status).toBe(402);
    expect(ok(await shop.get('/open-orders')).orders).toHaveLength(2);
    // Paid at the tea's own price, without the option (as any sale after the add-on ends).
    const sale = ok(await shop.post('/sales', { lines: [], openOrder: { id: bill.id, version: bill.version }, payments: cash('6000') }), 201);
    expect(sale).toMatchObject({ total: '6000.0000', bill: { label: 'Table 1' } });
    ok(await shop.post(`/open-orders/${other.id}/cancel`, { version: other.version }));
    expect(ok(await shop.get('/open-orders')).orders).toEqual([]);
  });
});
