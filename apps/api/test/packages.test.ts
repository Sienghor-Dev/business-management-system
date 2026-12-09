import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from './helpers';

/** Three plans (docs/plans/three-plans.md): Free; Pro, every feature for one branch; Multi-branch, every feature and any number of branches. */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

describe('packages', () => {
  it('sells Free, Pro $9 and Multi-branch $19, with yearly at ten months', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Tuk Tuk Coffee' });
    const { catalog } = (await owner.get('/subscription')).body.data;
    const price = (p: any, interval: string, currency = 'USD') => Number(p.prices.find((x: any) => x.interval === interval && x.currency === currency)?.amount);
    expect(catalog.map((p: any) => p.code)).toEqual(['free', 'pro', 'multi_location']);
    const [, pro, branches] = catalog;
    expect([price(pro, 'month'), price(pro, 'year')]).toEqual([9, 90]);
    expect([price(branches, 'month'), price(branches, 'year')]).toEqual([19, 190]);
    // Riel prices of their own (៛4,000 per dollar, round for KHQR).
    expect([price(pro, 'month', 'KHR'), price(pro, 'year', 'KHR')]).toEqual([36000, 360000]);
    expect([price(branches, 'month', 'KHR'), price(branches, 'year', 'KHR')]).toEqual([76000, 760000]);
    expect(catalog.every((p: any) => !p.isAddon)).toBe(true);
    // Multi-branch includes everything Pro sells.
    const branchFeatures = branches.features.map((f: any) => f.code);
    for (const f of pro.features) expect(branchFeatures).toContain(f.code);
  });

  it('Pro unlocks every feature for one branch', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Noodle House' });
    expect((await owner.post('/subscription/trials', { planCode: 'pro' })).status).toBe(201);
    const { features, limits } = (await owner.get('/subscription')).body.data.entitlements;
    for (const f of ['pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables', 'pos_advanced.hardware', 'crm.loyalty', 'finance.ledger', 'tax.reports', 'payroll.core']) {
      expect(features[f]).toBe('full');
    }
    expect(features['multi_location.locations']).not.toBe('full');
    expect(limits['users.max']).toBe(20);
    expect(limits['products.max']).toBeNull();
    expect(limits['locations.max']).toBe(1);
  });

  it('Multi-branch unlocks every feature and any number of branches and users', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Mekong Traders' });
    expect((await owner.post('/subscription/trials', { planCode: 'multi_location' })).status).toBe(201);
    const { features, limits } = (await owner.get('/subscription')).body.data.entitlements;
    for (const f of ['finance.ledger', 'tax.reports', 'payroll.core', 'pos_advanced.tables', 'crm.loyalty', 'multi_location.locations']) expect(features[f]).toBe('full');
    expect(limits['users.max']).toBeNull();
    expect(limits['locations.max']).toBeNull();
  });

  it('an administrator changes the riel price without touching the dollar price', async () => {
    const admin = await ctx.registerBusiness({ email: `pricing-admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const plan = (await admin.get('/platform/plans')).body.data.find((p: any) => p.code === 'pro');
    const prices = plan.prices.map(({ currency, amount, interval }: any) => ({ currency, interval, amount: currency === 'KHR' && interval === 'month' ? '35000' : amount }));
    const put = await admin.put('/platform/plans/pro', { ...plan, features: plan.features.map((f: any) => f.code), prices });
    expect(put.status).toBe(200);
    const after = (await admin.get('/platform/plans')).body.data.find((p: any) => p.code === 'pro');
    const shown = after.prices.map((p: any) => `${Number(p.amount)} ${p.currency}/${p.interval}`).sort();
    expect(shown).toEqual(['35000 KHR/month', '360000 KHR/year', '9 USD/month', '90 USD/year']);
  });
});
