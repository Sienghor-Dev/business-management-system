import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

describe('AUD-ENT Finance lapse and reactivation', () => {
  it('sales made while Finance is lapsed are reflected in the ledger after reactivation (or flagged)', async () => {
    const owner = await ctx.registerBusiness();
    const admin = await ctx.registerBusiness({ email: `admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const sub = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
    expect(sub.status).toBe(201);
    const p = (await owner.post('/products', { name: 'Soap', sku: 'S1', sellingPrice: '5000' })).body.data;
    expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '3000' }] })).status).toBe(201);
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] })).status).toBe(201);

    // Lapse
    expect((await admin.patch(`/platform/organizations/${owner.orgId}/subscriptions/${sub.body.data.id}`, { status: 'expired', note: 'Non-payment' })).status).toBe(200);
    expect((await owner.get('/finance/accounts')).status).toBe(200); // read-only history preserved
    expect((await owner.post('/finance/journals', { entryDate: '2026-01-01', description: 'x', lines: [] })).status).toBe(402);
    // Free features keep working: 3 more sales during the lapse
    for (let i = 0; i < 3; i++) expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] })).status).toBe(201);

    // Reactivate
    const again = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const tb = (await owner.get('/finance/trial-balance')).body.data;
    const bal = (code: string) => { const r = tb.rows.find((x: any) => x.code === code); return r ? Number(r.closingDebit) - Number(r.closingCredit) : 0; };
    const stockValue = (await owner.get(`/products/${p.id}`)).body.data.balances.reduce((s: number, b: any) => s + Number(b.totalValue), 0);
    // Expected: revenue 4 × 5,000 and inventory GL == stock valuation (6 × 3,000)
    expect({ revenue: -bal('4100'), inventoryGl: bal('1300'), stockValue }).toEqual({ revenue: 20000, inventoryGl: 18000, stockValue: 18000 });
  });
});
