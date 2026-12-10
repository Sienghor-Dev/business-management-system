/** More offline (Pro): new customers, pay later, points, voids and refunds done on a till without internet (docs/plans/offline-more.md). */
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
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
let n = 0;
const offlineSale = (c: Client, body: Record<string, unknown> & { charged: string; payments?: unknown[]; soldAt?: string; key?: string; voided?: unknown }) => {
  const { charged, soldAt, key, voided, payments, ...rest } = body;
  return c.post(
    '/sales',
    { ...rest, payments: payments ?? [{ method: 'cash', amount: charged }], offline: { ref: `OFF-T2-${++n}`, soldAt: soldAt ?? ago(30 * MIN), chargedTotal: charged, ...(voided ? { voided } : {}) } },
    { 'Idempotency-Key': key ?? crypto.randomUUID() },
  );
};

describe('more offline', () => {
  let owner: Client;
  let cashier: Client;
  let item: any;
  const line = (quantity = '1') => ({ productId: item.id, quantity, unitPrice: '10000' });
  const stock = async () => Number(ok(await owner.get(`/products/${item.id}`)).balances.reduce((s: number, b: any) => s + Number(b.quantity), 0));

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    item = ok(await owner.post('/products', { name: 'Noodles', sku: 'NDL', sellingPrice: '10000', initialStock: '100' }), 201);
  });

  it('adds a customer created on the till while offline, once, or uses the one with that phone', async () => {
    const id = crypto.randomUUID();
    const newCustomer = { id, name: 'Srey Pov', phone: '017 888 999' };
    const first = ok(await offlineSale(cashier, { customerId: id, newCustomer, lines: [line()], charged: '10000' }), 201);
    expect(first).toMatchObject({ customerId: id, customerName: 'Srey Pov' });
    // A second sale for the same new customer: the same customer.
    ok(await offlineSale(cashier, { customerId: id, newCustomer, lines: [line()], charged: '10000' }), 201);
    const listed = ok(await owner.get('/customers?search=Srey'));
    expect(listed.map((c: any) => c.id)).toEqual([id]);
    // Another till added "Pov" with the same phone: linked to the customer who has it.
    const other = crypto.randomUUID();
    const third = ok(await offlineSale(cashier, { customerId: other, newCustomer: { id: other, name: 'Pov', phone: '017-888-999' }, lines: [line()], charged: '10000' }), 201);
    expect(third.customerId).toBe(id);
    // Online, customers are added first.
    expect((await cashier.post('/sales', { customerId: other, newCustomer: { id: other, name: 'X' }, lines: [{ productId: item.id, quantity: '1' }], payments: [{ method: 'cash', amount: '10000' }] })).status).toBe(422);
  });

  it('sells to be paid later while offline', async () => {
    const c = ok(await owner.post('/customers', { name: 'Credit Customer', phone: '012 111 222' }), 201);
    const sale = ok(await offlineSale(cashier, { customerId: c.id, lines: [line('2')], charged: '20000', payments: [{ method: 'credit', amount: '20000' }] }), 201);
    expect(sale).toMatchObject({ balanceDue: '20000.0000', amountPaid: '0.0000', offlineFlags: [] });
  });

  it('uses points offline from the saved balance; points used elsewhere meanwhile become a discount, flagged', async () => {
    ok(await owner.put('/loyalty/settings', { enabled: true, spendPerPoint: '1000', pointValue: '10', minRedeemPoints: 50 }));
    const c = ok(await owner.post('/customers', { name: 'Points Fan', phone: '015 333 444' }), 201);
    ok(await owner.post(`/customers/${c.id}/loyalty/adjustments`, { points: 300, reason: 'Welcome' }), 201);
    const snap = ok(await cashier.get('/sales/offline-snapshot'));
    expect(snap.loyalty).toMatchObject({ pointValue: '10.0000', minRedeemPoints: 50 });
    // 200 points = 2,000 off: charged 8,000.
    const a = ok(await offlineSale(cashier, { customerId: c.id, redeemPoints: 200, lines: [line()], charged: '8000' }), 201);
    expect(a).toMatchObject({ loyaltyPointsRedeemed: 200, total: '8000.0000', offlineFlags: [] });
    // A second till used 200 too, but only 100 + earned points were left: the sale keeps what the customer paid.
    const b = ok(await offlineSale(cashier, { customerId: c.id, redeemPoints: 200, lines: [line()], charged: '8000' }), 201);
    expect(b.total).toBe('8000.0000');
    expect(b.loyaltyPointsRedeemed).toBeLessThan(200);
    expect(b.offlineFlags).toEqual(expect.arrayContaining(['points_short', 'total_differs']));
  });

  it('records a sale voided on the device before it was sent, voided at that moment', async () => {
    const before = await stock();
    const at = ago(10 * MIN);
    const key = crypto.randomUUID();
    const sale = ok(await offlineSale(owner, { key, lines: [line('3')], charged: '30000', soldAt: ago(20 * MIN), voided: { reason: 'Rang up the wrong table', at } }), 201);
    expect(sale).toMatchObject({ status: 'voided', voidReason: 'Rang up the wrong table' });
    expect(new Date(sale.voidedAt).toISOString()).toBe(at);
    expect(await stock()).toBe(before);
    // Sent again: still one sale, still voided.
    const again = ok(await offlineSale(owner, { key, lines: [line('3')], charged: '30000', soldAt: ago(20 * MIN), voided: { reason: 'Rang up the wrong table', at } }));
    expect(again).toMatchObject({ id: sale.id, status: 'voided' });
    // A cashier without the void permission: the sale is kept and flagged for a manager.
    const kept = ok(await offlineSale(cashier, { lines: [line()], charged: '10000', voided: { reason: 'Oops', at } }), 201);
    expect(kept).toMatchObject({ status: 'completed', offlineFlags: ['void_failed'] });
  });

  it('voids a sale already on the server as of when it was voided offline, once', async () => {
    const sale = ok(await owner.post('/sales', { lines: [{ productId: item.id, quantity: '1' }], payments: [{ method: 'cash', amount: '10000' }] }), 201);
    const at = new Date().toISOString();
    const voided = ok(await owner.post(`/sales/${sale.id}/void`, { reason: 'Customer changed mind', offline: { at } }));
    expect(new Date(voided.voidedAt).toISOString()).toBe(at);
    ok(await owner.post(`/sales/${sale.id}/void`, { reason: 'Customer changed mind', offline: { at } }));
    expect((await owner.post(`/sales/${sale.id}/void`, { reason: 'Again', offline: { at: ago(5 * 24 * 60 * MIN) } })).status).toBe(422);
  });

  it('refunds with the till\'s key exactly once, dated when it was done offline', async () => {
    const sale = ok(await owner.post('/sales', { lines: [{ productId: item.id, quantity: '2' }], payments: [{ method: 'cash', amount: '20000' }] }), 201);
    const key = crypto.randomUUID();
    const body = { reason: 'Cold food', restock: false, method: 'cash', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }], offline: { at: ago(5 * MIN) } };
    const r1 = ok(await owner.post(`/sales/${sale.id}/refunds`, body, { 'Idempotency-Key': key }), 201);
    const r2 = ok(await owner.post(`/sales/${sale.id}/refunds`, body, { 'Idempotency-Key': key }), 201);
    expect(r2.id).toBe(r1.id);
    expect(r1.refundedOfflineAt).toBeTruthy();
    expect(ok(await owner.get(`/sales/${sale.id}`)).refundedTotal).toBe('10000.0000');
  });
});
