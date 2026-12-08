import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Client;
beforeAll(async () => {
  ctx = await setupTestApp();
  owner = await ctx.registerBusiness({ businessName: 'Costing Co' });
  await owner.post('/subscription/trials', { planCode: 'business' });
});
afterAll(async () => ctx.close());

describe('finance settings: costing method and revaluation', () => {
  it('exposes the costing method as a business setting', async () => {
    const s = (await owner.get('/finance/settings')).body.data;
    expect(s.costingMethod).toBe('weighted_average');
    expect(s.costingMethods).toEqual([expect.objectContaining({ method: 'weighted_average', label: 'Moving weighted average' })]);
    expect(s.costingMethodLocked).toBe(false);
    expect((await owner.patch('/finance/settings', { costingMethod: 'weighted_average' })).status).toBe(200);
    expect((await owner.patch('/finance/settings', { costingMethod: 'lifo' })).status).toBe(422);
  });

  it('locks the costing method once stock has been valued', async () => {
    await owner.post('/products', { name: 'Rice 5kg', sku: 'RICE5', sellingPrice: '30000', initialStock: '10' });
    const s = (await owner.get('/finance/settings')).body.data;
    expect(s.costingMethodLocked).toBe(true);
    expect((await owner.patch('/finance/settings', { costingMethod: 'weighted_average', cashVarianceApprovalThreshold: '5000' })).status).toBe(200);
    expect((await owner.get('/finance/settings')).body.data.cashVarianceApprovalThreshold).toBe('5000.0000');
  });

  it('revalues stock on hand and posts the difference', async () => {
    const product = (await owner.get('/products', { search: 'RICE5' })).body.data[0];
    const res = await owner.post('/finance/inventory/revalue', { productId: product.id, unitCost: '20000', reason: 'Supplier price list' });
    expect(res.status).toBe(201);
    const valuation = (await owner.get('/finance/reports/inventory-valuation')).body.data;
    const row = valuation.find((r: any) => r.sku === 'RICE5');
    expect(Number(row.value ?? row.totalValue)).toBe(200000);
    expect((await owner.get('/finance/trial-balance')).body.data.balanced).toBe(true);
    const audit = (await owner.get('/audit-logs', { action: 'inventory.revalued' })).body.data;
    expect(JSON.stringify(audit)).toContain('Supplier price list');
  });
});
