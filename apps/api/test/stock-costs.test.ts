/** Stock costs: a cost per unit on a new product's initial stock, and revaluing stock that was added without one. */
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
const valueOf = (p: any) => p.balances.reduce((n: number, b: any) => n + Number(b.totalValue), 0);

describe('stock costs', () => {
  let owner: Client;
  beforeAll(async () => {
    owner = await ctx.registerBusiness();
  });

  it('on Free, initial stock with a cost is refused (costing is Pro)', async () => {
    expect((await owner.post('/products', { name: 'Speaker', sku: 'SPK-FREE', sellingPrice: '50', initialStock: '2', initialUnitCost: '30' })).status).toBe(402);
    // Without a cost it still works, as before.
    ok(await owner.post('/products', { name: 'Speaker', sku: 'SPK-FREE', sellingPrice: '50', initialStock: '2' }), 201);
  });

  it('values initial stock at the cost given, so it is not listed as having no cost', async () => {
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    const p = ok(await owner.post('/products', { name: 'Tronsmart Force Max', sku: 'TFM', sellingPrice: '80', initialStock: '4', initialUnitCost: '45' }), 201);
    const detail = ok(await owner.get(`/products/${p.id}`));
    expect(valueOf(detail)).toBe(180);
    expect(Number(detail.balances[0].averageCost)).toBe(45);
    const uncosted = ok(await owner.get('/finance/inventory/uncosted'));
    expect(uncosted.products.map((x: any) => x.name)).not.toContain('Tronsmart Force Max');
  });

  it('someone without costing.manage cannot set the cost', async () => {
    const cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    expect((await cashier.post('/finance/inventory/revalue', { productId: (await owner.get('/products?search=SPK-FREE')).body.data[0].id, unitCost: '30', reason: 'x' })).status).toBe(403);
  });

  it('stock added without a cost is revalued and leaves the no-cost list', async () => {
    const speaker = (await owner.get('/products?search=SPK-FREE')).body.data[0];
    expect(ok(await owner.get('/finance/inventory/uncosted')).products.map((x: any) => x.name)).toContain('Speaker');
    ok(await owner.post('/finance/inventory/revalue', { productId: speaker.id, unitCost: '30', reason: 'Cost missing when the stock was added' }), 201);
    expect(valueOf(ok(await owner.get(`/products/${speaker.id}`)))).toBe(60);
    expect(ok(await owner.get('/finance/inventory/uncosted')).count).toBe(0);
    expect(ok(await owner.get('/finance/trial-balance')).balanced).toBe(true);
  });
});
