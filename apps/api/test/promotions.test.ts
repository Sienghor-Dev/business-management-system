/**
 * Automatic promotions and percentage discounts at the POS (Free plan): promotion first, then a manual
 * line discount on what is left, then the order discount. Limits hold across sales; voids give units back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Client;
let rice: { id: string };
let water: { id: string };
let drinks: { id: string };
beforeAll(async () => {
  ctx = await setupTestApp();
  owner = await ctx.registerBusiness({ businessName: 'Promo Mart' });
  drinks = (await owner.post('/categories', { name: 'Drinks' })).body.data;
  rice = (await owner.post('/products', { name: 'Rice 5kg', sku: 'R5', sellingPrice: '20000', initialStock: '100' })).body.data;
  water = (await owner.post('/products', { name: 'Water', sku: 'W1', sellingPrice: '1000', initialStock: '100', categoryId: drinks.id })).body.data;
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const tomorrow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date(Date.now() + 86_400_000));
const quote = async (c: Client, body: object) => {
  const r = await c.post('/sales/quote', body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.data;
};
const sell = async (c: Client, lines: object[], extra: object = {}) => {
  const q = await quote(c, { lines, ...extra });
  const r = await c.post('/sales', { lines, ...extra, payments: [{ method: 'cash', amount: q.total }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data;
};
const promotion = async (id: string) => (await owner.get(`/promotions/${id}`)).body.data;
const n = (v: string) => Number(v);

describe('promotions', () => {
  it('applies 10% to at most 2 units per sale and 5 units overall, and gives units back on void', async () => {
    const p = (await owner.post('/promotions', { name: 'Rice week', discountType: 'percent', discountValue: '10', productIds: [rice.id], maxTotalUnits: '5', maxUnitsPerSale: '2', startsOn: today(), endsOn: today() })).body.data;
    expect(p).toMatchObject({ state: 'running', unitsUsed: '0.000000' });

    // 3 units: 2 at 10% off (2 × 2,000), the third at full price.
    const q = await quote(owner, { lines: [{ productId: rice.id, quantity: '3' }] });
    expect(q.lines[0]).toMatchObject({ promotionId: p.id, promotionName: 'Rice week', promotionUnits: '2' });
    expect({ discount: n(q.lines[0].promotionDiscount), total: n(q.total) }).toEqual({ discount: 4000, total: 56000 });

    const s1 = await sell(owner, [{ productId: rice.id, quantity: '3' }]);
    const s2 = await sell(owner, [{ productId: rice.id, quantity: '2' }]);
    expect(n((await promotion(p.id)).unitsUsed)).toBe(4);
    // Only 1 unit left overall, even though 2 per sale are allowed.
    expect((await quote(owner, { lines: [{ productId: rice.id, quantity: '2' }] })).lines[0].promotionUnits).toBe('1');
    await sell(owner, [{ productId: rice.id, quantity: '1' }]);
    expect(await promotion(p.id)).toMatchObject({ state: 'sold_out' });
    expect((await quote(owner, { lines: [{ productId: rice.id, quantity: '1' }] })).lines[0].promotionId).toBeNull();

    // Voiding a promoted sale returns its units.
    expect((await owner.post(`/sales/${s2.id}/void`, { reason: 'Customer changed mind' })).status).toBe(200);
    expect(await promotion(p.id)).toMatchObject({ state: 'running' });
    expect(n((await promotion(p.id)).unitsUsed)).toBe(3);
    // A promotion that has sold units cannot get a limit below what was sold.
    expect((await owner.put(`/promotions/${p.id}`, { name: 'Rice week', discountType: 'percent', discountValue: '10', productIds: [rice.id], maxTotalUnits: '2' })).status).toBe(422);
    expect(s1.lines[0]).toBeTruthy();
    await owner.post(`/promotions/${p.id}/status`, { status: 'archived' });
  });

  it('stacks a manual percentage on the line after the promotion, then an order percentage', async () => {
    const p = (await owner.post('/promotions', { name: 'Drinks 1,000 off... capped', discountType: 'amount', discountValue: '200', appliesTo: 'categories', categoryIds: [drinks.id] })).body.data;
    // Water 10 × 1,000 = 10,000; promo 200 × 10 = 2,000 → 8,000; manual 25% → 2,000 → 6,000; order 10% → 600 → 5,400.
    const q = await quote(owner, { lines: [{ productId: water.id, quantity: '10', discountPercent: '25' }], orderDiscountPercent: '10' });
    expect({ promo: n(q.lines[0].promotionDiscount), manual: n(q.lines[0].manualDiscount), order: n(q.orderDiscount), total: n(q.total), discountTotal: n(q.discountTotal) })
      .toEqual({ promo: 2000, manual: 2000, order: 600, total: 5400, discountTotal: 4600 });
    const sale = await sell(owner, [{ productId: water.id, quantity: '10', discountPercent: '25' }], { orderDiscountPercent: '10' });
    expect(n(sale.total)).toBe(5400);
    expect(sale.lines[0]).toMatchObject({ promotionId: p.id });
    // Amount and percentage together are refused.
    expect((await owner.post('/sales/quote', { lines: [{ productId: water.id, quantity: '1', discountAmount: '100', discountPercent: '10' }] })).status).toBe(422);
    await owner.post(`/promotions/${p.id}/status`, { status: 'archived' });
  });

  it('does not apply before its start date or while paused', async () => {
    const later = (await owner.post('/promotions', { name: 'Tomorrow', discountType: 'percent', discountValue: '50', appliesTo: 'all', startsOn: tomorrow() })).body.data;
    expect(later.state).toBe('scheduled');
    expect((await quote(owner, { lines: [{ productId: rice.id, quantity: '1' }] })).lines[0].promotionId).toBeNull();
    const now = (await owner.post('/promotions', { name: 'All 5%', discountType: 'percent', discountValue: '5', appliesTo: 'all' })).body.data;
    expect((await quote(owner, { lines: [{ productId: rice.id, quantity: '1' }] })).lines[0].promotionId).toBe(now.id);
    await owner.post(`/promotions/${now.id}/status`, { status: 'paused' });
    expect((await promotion(now.id)).state).toBe('paused');
    expect((await quote(owner, { lines: [{ productId: rice.id, quantity: '1' }] })).lines[0].promotionId).toBeNull();
    for (const id of [later.id, now.id]) await owner.post(`/promotions/${id}/status`, { status: 'archived' });
    expect((await owner.get('/promotions')).body.data.some((x: any) => [later.id, now.id].includes(x.id))).toBe(false);
  });

  it('applies to cashiers automatically, but manual discounts still need permission', async () => {
    const p = (await owner.post('/promotions', { name: 'Rice 1,000 off', discountType: 'amount', discountValue: '1000', productIds: [rice.id] })).body.data;
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect(n((await quote(cashier, { lines: [{ productId: rice.id, quantity: '1' }] })).total)).toBe(19000);
    expect((await cashier.post('/sales/quote', { lines: [{ productId: rice.id, quantity: '1', discountPercent: '10' }] })).status).toBe(403);
    expect((await cashier.post('/promotions', { name: 'x', discountType: 'percent', discountValue: '5', appliesTo: 'all' })).status).toBe(403);
    await owner.post(`/promotions/${p.id}/status`, { status: 'archived' });
  });

  it('validates input and refuses another business’s products', async () => {
    expect((await owner.post('/promotions', { name: 'Too much', discountType: 'percent', discountValue: '120', appliesTo: 'all' })).status).toBe(422);
    expect((await owner.post('/promotions', { name: 'No targets', discountType: 'percent', discountValue: '10', productIds: [] })).status).toBe(422);
    expect((await owner.post('/promotions', { name: 'Backwards', discountType: 'percent', discountValue: '10', appliesTo: 'all', startsOn: tomorrow(), endsOn: today() })).status).toBe(422);
    const other = await ctx.registerBusiness();
    const foreign = (await other.post('/products', { name: 'Theirs', sku: 'T1', sellingPrice: '1' })).body.data;
    expect((await owner.post('/promotions', { name: 'Steal', discountType: 'percent', discountValue: '10', productIds: [foreign.id] })).status).toBe(404);
    expect((await other.get('/promotions')).body.data).toEqual([]);
  });
});
