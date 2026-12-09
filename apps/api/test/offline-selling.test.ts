/** Offline selling (Advanced POS): sales made without internet and sent later (docs/plans/offline-selling.md). */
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
const product = async (c: Client, price = '10000', stock = '100') =>
  ok(await c.post('/products', { name: `Item ${crypto.randomUUID().slice(0, 6)}`, sku: `SKU-${crypto.randomUUID().slice(0, 8)}`, sellingPrice: price, initialStock: stock }), 201);
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const HOUR = 3_600_000;
let n = 0;
/** An offline sale as the till sends it: its own key, receipt number, time and the total it charged. */
const offlineSale = (c: Client, body: { lines: { productId: string; quantity: string; unitPrice: string }[]; charged: string; soldAt?: string; paid?: string; key?: string; [k: string]: unknown }) => {
  const { charged, soldAt, paid, key, ...rest } = body;
  return c.post(
    '/sales',
    { ...rest, payments: [{ method: 'cash', amount: paid ?? charged }], offline: { ref: `OFF-T1-${++n}`, soldAt: soldAt ?? ago(HOUR), chargedTotal: charged } },
    { 'Idempotency-Key': key ?? crypto.randomUUID() },
  );
};
const stockOf = async (c: Client, id: string) => Number(ok(await c.get(`/products/${id}`)).balances.reduce((s: number, b: any) => s + Number(b.quantity), 0));

describe('offline selling', () => {
  let owner: Client;
  let cashier: Client;
  let item: any;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    item = await product(owner, '10000', '100');
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
  });

  it('is part of the Advanced POS add-on', async () => {
    expect((await owner.get('/sales/offline-snapshot')).status).toBe(402);
    // The till keeps a sale the server will not take (the trial may have ended while it was offline).
    const r = await offlineSale(cashier, { lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000' });
    expect(r.status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
  });

  it('gives the till a snapshot to sell from: prices, tax, promotions and customers', async () => {
    ok(await owner.post('/promotions', { name: 'Week deal', discountType: 'percent', discountValue: '10', productIds: [item.id] }), 201);
    ok(await owner.post('/customers', { name: 'Sok Dara', phone: '012 555 777' }), 201);
    const s = ok(await cashier.get('/sales/offline-snapshot'));
    expect(s.products.find((p: any) => p.id === item.id)).toMatchObject({ listPrice: '10000.0000', taxRate: '0' });
    expect(Number(s.products.find((p: any) => p.id === item.id).onHand)).toBe(100);
    expect(s.promotions).toEqual([expect.objectContaining({ name: 'Week deal', productIds: [item.id], endsOn: null })]);
    expect(s.customers.map((c: any) => c.name)).toEqual(['Sok Dara']);
    expect(s).toMatchObject({ currency: 'KHR', pricesIncludeTax: false });
    ok(await owner.post(`/promotions/${s.promotions[0].id}/status`, { status: 'archived' }));
  });

  it('records the sale when it was sold, once, with a real sale number', async () => {
    const soldAt = ago(26 * HOUR);
    const key = crypto.randomUUID();
    const sale = ok(await offlineSale(cashier, { key, soldAt, lines: [{ productId: item.id, quantity: '2', unitPrice: '10000' }], charged: '20000' }), 201);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date(soldAt));
    expect(sale).toMatchObject({ soldOffline: true, offlineRef: expect.stringMatching(/^OFF-T1-/), businessDate: day, total: '20000.0000', offlineFlags: [] });
    expect(new Date(sale.completedAt).toISOString()).toBe(soldAt);
    expect(sale.saleNo).toMatch(/^SAL-/);
    // Sent again (the answer was lost): the same sale, not a second one.
    const again = ok(await offlineSale(cashier, { key, soldAt, lines: [{ productId: item.id, quantity: '2', unitPrice: '10000' }], charged: '20000' }));
    expect(again.id).toBe(sale.id);
  });

  it('keeps the price the till charged when it changed meanwhile, and flags it', async () => {
    const p = await product(owner, '5000');
    ok(await owner.patch(`/products/${p.id}`, { sellingPrice: '6000' }));
    // A cashier without the discount permission: the old price is the till's list price, not a discount.
    const sale = ok(await offlineSale(cashier, { lines: [{ productId: p.id, quantity: '1', unitPrice: '5000' }], charged: '5000' }), 201);
    expect(sale).toMatchObject({ total: '5000.0000', offlineFlags: ['price_changed'] });
  });

  it('records a sale that takes stock below zero, and flags it', async () => {
    const p = await product(owner, '1000', '1');
    const sale = ok(await offlineSale(cashier, { lines: [{ productId: p.id, quantity: '3', unitPrice: '1000' }], charged: '3000' }), 201);
    expect(sale.offlineFlags).toEqual(['stock_below_zero']);
    expect(await stockOf(owner, p.id)).toBe(-2);
  });

  it('brings the total down to what the customer paid when the server prices higher, and flags it', async () => {
    const p = await product(owner, '8000');
    const sale = ok(await offlineSale(cashier, { lines: [{ productId: p.id, quantity: '1', unitPrice: '8000' }], charged: '7200' }), 201);
    expect(sale).toMatchObject({ total: '7200.0000', balanceDue: '0.0000', offlineFlags: ['total_differs'], offlineChargedTotal: '7200.0000' });
  });

  it('keeps a sale it cannot record as an issue, so the till can let go of it', async () => {
    const key = crypto.randomUUID();
    const old = await offlineSale(cashier, { key, soldAt: ago(4 * 24 * HOUR), lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000' });
    expect(old.status).toBe(422);
    expect(old.body.error).toMatchObject({ code: 'OFFLINE_SALE_REFUSED', message: expect.stringContaining('more than 3 days old') });
    const issueId = old.body.error.details.issueId;
    // Sent again: the same issue.
    const again = await offlineSale(cashier, { key, soldAt: ago(4 * 24 * HOUR), lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000' });
    expect(again.body.error.details.issueId).toBe(issueId);

    const future = await offlineSale(cashier, { soldAt: new Date(Date.now() + HOUR).toISOString(), lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000' });
    expect(future.body.error).toMatchObject({ code: 'OFFLINE_SALE_REFUSED', message: expect.stringContaining('future') });

    const gone = await product(owner, '2000');
    ok(await owner.post(`/products/${gone.id}/deactivate`, {}));
    const inactive = await offlineSale(cashier, { lines: [{ productId: gone.id, quantity: '1', unitPrice: '2000' }], charged: '2000' });
    expect(inactive.body.error).toMatchObject({ code: 'OFFLINE_SALE_REFUSED', message: expect.stringContaining('inactive') });

    const short = await offlineSale(cashier, { lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000', paid: '4000' });
    expect(short.body.error).toMatchObject({ code: 'OFFLINE_SALE_REFUSED', message: expect.stringContaining('Payment is short') });
    // Nothing was sold for the refused ones.
    expect(ok(await owner.get('/sales', { pageSize: 100 } as never)).filter((s: any) => s.total === '4000.0000')).toEqual([]);
  });

  it('a manager reviews flagged sales and deals with refused ones', async () => {
    expect((await cashier.get('/sales/offline-review')).status).toBe(403);
    const review = ok(await owner.get('/sales/offline-review'));
    expect(review.flagged.map((s: any) => s.flags[0]).sort()).toEqual(['price_changed', 'stock_below_zero', 'total_differs']);
    expect(review.issues).toHaveLength(4);
    expect(review.issues[0]).toMatchObject({ reason: expect.stringContaining('3 days'), lines: [{ productId: item.id, name: item.name, quantity: '1', unitPrice: '10000' }], payments: [{ method: 'cash', amount: '10000' }] });

    // Only the people who review offline sales are told about them.
    expect(ok(await owner.get('/notifications')).map((x: any) => x.type)).toContain('offline_review');
    expect(ok(await cashier.get('/notifications')).map((x: any) => x.type)).not.toContain('offline_review');

    ok(await owner.post(`/sales/${review.flagged[0].id}/offline-review`, { note: 'Price list updated on Monday' }));
    expect((await owner.post(`/sales/${review.flagged[0].id}/offline-review`, {})).status).toBe(404);
    expect((await owner.post(`/sales/offline-issues/${review.issues[0].id}/resolve`, {})).status).toBe(422);
    ok(await owner.post(`/sales/offline-issues/${review.issues[0].id}/resolve`, { note: 'Re-entered as SAL-000099' }));
    const after = ok(await owner.get('/sales/offline-review'));
    expect([after.flagged.length, after.issues.length]).toEqual([2, 3]);
  });

  it('records points the customer no longer has as a discount, and flags it', async () => {
    // No points programme any more (or the points were used elsewhere): the sale is kept, the points are not.
    const c = ok(await owner.post('/customers', { name: 'Points Customer', phone: '099 000 111' }), 201);
    const sale = ok(await offlineSale(cashier, { customerId: c.id, redeemPoints: 10, lines: [{ productId: item.id, quantity: '1', unitPrice: '10000' }], charged: '10000' }), 201);
    expect(sale).toMatchObject({ loyaltyPointsRedeemed: 0, offlineFlags: ['points_short'] });
  });
});

describe('offline sales and the cash register', () => {
  it('goes into the register that was open when it was sold, unless that one has been closed since', async () => {
    const owner = await ctx.registerBusiness();
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    const item = await product(owner, '5000');

    const first = ok(await owner.post('/finance/cash-sessions', { openingFloat: '0' }), 201);
    await new Promise((r) => setTimeout(r, 20));
    const midFirst = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 20));
    ok(await owner.post(`/finance/cash-sessions/${first.id}/close`, { countedCash: '0' }));
    const second = ok(await owner.post('/finance/cash-sessions', { openingFloat: '0' }), 201);

    // Sold while the first register was open (it has since been closed): flagged, kept out of its count.
    const late = ok(await offlineSale(owner, { soldAt: midFirst, lines: [{ productId: item.id, quantity: '1', unitPrice: '5000' }], charged: '5000' }), 201);
    expect(late).toMatchObject({ offlineFlags: ['register_closed'], cashSessionId: null });
    // Sold during the register that is open now: goes into it.
    const now = ok(await offlineSale(owner, { soldAt: new Date().toISOString(), lines: [{ productId: item.id, quantity: '1', unitPrice: '5000' }], charged: '5000' }), 201);
    expect(now).toMatchObject({ offlineFlags: [], cashSessionId: second.id });
  });
});
