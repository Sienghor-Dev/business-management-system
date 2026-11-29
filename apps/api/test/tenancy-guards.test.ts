/** Regression test for audit finding F-17: base currency and timezone are fixed once any activity exists. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const onboarding = (baseCurrency: string, timezone = 'Asia/Phnom_Penh') => ({ baseCurrency, timezone, locationName: 'Main Store' });

describe('F-17 base currency and timezone guards', () => {
  it('onboarding cannot switch currency or timezone once stock has been received (not only after sales)', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/products', { name: 'Rice', sku: 'R', sellingPrice: '5000', initialStock: '10' })).status).toBe(201);
    const usd = await owner.post('/organization/onboarding', onboarding('USD'));
    expect(usd.status).toBe(422);
    expect(usd.body.error.message).toMatch(/Base currency/);
    expect((await owner.post('/organization/onboarding', onboarding('KHR', 'Asia/Bangkok'))).body.error.message).toMatch(/timezone/);
    expect((await owner.post('/organization/onboarding', onboarding('KHR'))).status).toBe(200); // unchanged values are fine
  });

  it('a business without activity may still choose both', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/organization/onboarding', onboarding('USD', 'Asia/Bangkok'))).status).toBe(200);
    expect((await owner.patch('/organization', { timezone: 'Asia/Phnom_Penh' })).status).toBe(200);
  });

  it('the timezone cannot be edited after transactions; other profile fields can', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/organization/onboarding', onboarding('KHR'))).status).toBe(200);
    const p = (await owner.post('/products', { name: 'Tea', sku: 'T', sellingPrice: '1000', initialStock: '5' })).body.data;
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })).status).toBe(201);
    expect((await owner.patch('/organization', { timezone: 'Asia/Bangkok' })).status).toBe(422);
    expect((await owner.patch('/organization', { timezone: 'Asia/Phnom_Penh', phone: '012 345 678' })).status).toBe(200);
  });
});
