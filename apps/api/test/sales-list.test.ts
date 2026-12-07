/** Sales history filters: by product (including a product's variants), within the caller's own scope. */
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
const sell = async (c: Client, lines: { productId: string; quantity: string }[], amount: string) =>
  ok(await c.post('/sales', { lines, payments: [{ method: 'cash', amount }] }), 201);

describe('GET /sales?productId=', () => {
  it('lists only sales containing the product, with the quantity of it sold', async () => {
    const owner = await ctx.registerBusiness();
    const rice = ok(await owner.post('/products', { name: 'Rice', sku: 'RICE', sellingPrice: '1000', initialStock: '50' }), 201);
    const oil = ok(await owner.post('/products', { name: 'Oil', sku: 'OIL', sellingPrice: '1000', initialStock: '50' }), 201);
    const riceOnly = await sell(owner, [{ productId: rice.id, quantity: '2' }], '2000');
    await sell(owner, [{ productId: oil.id, quantity: '1' }], '1000');
    const both = await sell(owner, [{ productId: oil.id, quantity: '1' }, { productId: rice.id, quantity: '3' }], '4000');

    const r = await owner.get(`/sales?productId=${rice.id}`);
    ok(r);
    expect(r.body.meta.total).toBe(2);
    expect(r.body.data.map((s: any) => [s.id, Number(s.productQuantity)])).toEqual([
      [both.id, 3],
      [riceOnly.id, 2],
    ]);
    // Without the filter: every sale, and no per-product quantity.
    const all = await owner.get('/sales');
    expect(all.body.meta.total).toBe(3);
    expect(all.body.data[0].productQuantity).toBeUndefined();
    // A product of no sale (or of another business) matches nothing.
    expect((await owner.get(`/sales?productId=${crypto.randomUUID()}`)).body.meta.total).toBe(0);
    expect((await owner.get('/sales?productId=not-a-uuid')).status).toBe(422);
  });

  it('a product with variants matches sales of any of its variants', async () => {
    const owner = await ctx.registerBusiness();
    const shirt = ok(await owner.post('/products', { name: 'Shirt', sku: 'SH', sellingPrice: '5000' }), 201);
    const [m, l] = ok(await owner.post(`/products/${shirt.id}/variants`, { variants: [{ sku: 'SH-M', attributes: { size: 'M' } }, { sku: 'SH-L', attributes: { size: 'L' } }] }), 201);
    ok(await owner.post('/stock/operations', { type: 'receipt', reason: 'delivery', lines: [{ productId: m.id, quantity: '5' }, { productId: l.id, quantity: '5' }] }), 201);
    await sell(owner, [{ productId: m.id, quantity: '1' }], '5000');
    await sell(owner, [{ productId: m.id, quantity: '1' }, { productId: l.id, quantity: '2' }], '15000');

    const byParent = await owner.get(`/sales?productId=${shirt.id}`);
    expect(byParent.body.meta.total).toBe(2);
    expect(byParent.body.data.map((s: any) => Number(s.productQuantity))).toEqual([3, 1]);
    expect((await owner.get(`/sales?productId=${l.id}`)).body.meta.total).toBe(1);
  });

  it('a cashier filtering by product still sees only their own sales', async () => {
    const owner = await ctx.registerBusiness();
    const tea = ok(await owner.post('/products', { name: 'Tea', sku: 'TEA', sellingPrice: '1000', initialStock: '20' }), 201);
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    await sell(owner, [{ productId: tea.id, quantity: '1' }], '1000');
    await sell(cashier, [{ productId: tea.id, quantity: '1' }], '1000');
    expect((await owner.get(`/sales?productId=${tea.id}`)).body.meta.total).toBe(2);
    expect((await cashier.get(`/sales?productId=${tea.id}`)).body.meta.total).toBe(1);
  });
});
