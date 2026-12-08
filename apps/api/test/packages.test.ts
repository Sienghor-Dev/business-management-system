import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from './helpers';

/** Packages for Cambodia (docs/plans/cambodia-packages.md): Free, then Pro and Business, and Multi-branch as the one add-on. */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

describe('packages', () => {
  it('sells Free, Pro $9, Business $25 and Multi-branch $12, with yearly at ten months', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Tuk Tuk Coffee' });
    const { catalog } = (await owner.get('/subscription')).body.data;
    const price = (p: any, interval: string) => Number(p.prices.find((x: any) => x.interval === interval)?.amount);
    expect(catalog.map((p: any) => p.code)).toEqual(['free', 'pro', 'business', 'multi_location']);
    const [, pro, business, branches] = catalog;
    expect([price(pro, 'month'), price(pro, 'year')]).toEqual([9, 90]);
    expect([price(business, 'month'), price(business, 'year')]).toEqual([25, 250]);
    expect([price(branches, 'month'), price(branches, 'year')]).toEqual([12, 120]);
    expect(pro.isAddon).toBe(false);
    expect(branches.isAddon).toBe(true);
    // Business includes everything Pro sells.
    const businessFeatures = business.features.map((f: any) => f.code);
    for (const f of pro.features) expect(businessFeatures).toContain(f.code);
  });

  it('Pro unlocks the till features and loyalty, not the books', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Noodle House' });
    expect((await owner.post('/subscription/trials', { planCode: 'pro' })).status).toBe(201);
    const { features, limits } = (await owner.get('/subscription')).body.data.entitlements;
    for (const f of ['pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables', 'pos_advanced.hardware', 'crm.loyalty']) expect(features[f]).toBe('full');
    expect(features['finance.ledger']).not.toBe('full');
    expect(limits['users.max']).toBe(10);
    expect(limits['products.max']).toBeNull();
  });

  it('Business unlocks the books, tax and payroll as well as everything in Pro', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Mekong Traders' });
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    const { features, limits } = (await owner.get('/subscription')).body.data.entitlements;
    for (const f of ['finance.ledger', 'tax.reports', 'payroll.core', 'pos_advanced.tables', 'crm.loyalty']) expect(features[f]).toBe('full');
    expect(limits['users.max']).toBe(20);
    expect(limits['locations.max']).toBe(1); // more branches are the Multi-branch add-on
  });
});
