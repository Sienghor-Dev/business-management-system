/**
 * Changing the base currency before trading starts: stored base-currency amounts are converted at
 * the rate the owner gives ("1 USD = 4,100 KHR"), and the switch is refused once activity exists.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const usdKhr = (rate: string) => ({ fromCurrency: 'USD', toCurrency: 'KHR', rate });
const profileCurrency = async (owner: Client) => (await owner.get('/organization')).body.data.organization.baseCurrency;

describe('base currency change', () => {
  it('converts prices and limits at the given rate, both ways, and saves the rate for the POS', async () => {
    const owner = await ctx.registerBusiness();
    expect(await profileCurrency(owner)).toBe('KHR');
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    const p = (await owner.post('/products', { name: 'Coffee beans 1kg', sku: 'CB1', sellingPrice: '41000' })).body.data;
    const cust = (await owner.post('/finance/customers', { name: 'Hotel Riverside', creditLimit: '410000' })).body.data;

    const preview = (await owner.get('/organization/base-currency/preview?currency=USD')).body.data;
    expect(preview).toMatchObject({ from: 'KHR', to: 'USD', allowed: true, reason: null, needsRate: true, converts: { products: 1, customerCreditLimits: 1 } });

    // A rate is required when there is something to convert, and it must name the two currencies.
    expect((await owner.post('/organization/base-currency', { currency: 'USD' })).status).toBe(422);
    expect((await owner.post('/organization/base-currency', { currency: 'USD', rate: { fromCurrency: 'VND', toCurrency: 'KHR', rate: '0.16' } })).status).toBe(422);
    expect(await profileCurrency(owner)).toBe('KHR');

    const res = await owner.post('/organization/base-currency', { currency: 'USD', rate: usdKhr('4100') });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await profileCurrency(owner)).toBe('USD');
    const product = (await owner.get(`/products/${p.id}`)).body.data;
    expect({ price: Number(product.sellingPrice), currency: product.currency }).toEqual({ price: 10, currency: 'USD' });
    const customer = (await owner.get(`/finance/customers/${cust.id}`)).body.data;
    expect(Number(customer.creditLimit ?? customer.customer?.creditLimit)).toBe(100);
    // The rate is now available to accept riel cash at the POS of a USD business.
    expect((await owner.get('/exchange-rates')).body.data.some((r: any) => r.fromCurrency === 'USD' && r.toCurrency === 'KHR' && Number(r.rate) === 4100)).toBe(true);

    // Back to riel with the same rate restores the original figures.
    expect((await owner.post('/organization/base-currency', { currency: 'KHR', rate: usdKhr('4100') })).status).toBe(200);
    expect(Number((await owner.get(`/products/${p.id}`)).body.data.sellingPrice)).toBe(41000);
  });

  it('needs no rate when nothing is priced yet', async () => {
    const owner = await ctx.registerBusiness();
    const preview = (await owner.get('/organization/base-currency/preview?currency=USD')).body.data;
    expect(preview).toMatchObject({ allowed: true, needsRate: false });
    expect((await owner.post('/organization/base-currency', { currency: 'USD' })).status).toBe(200);
    expect(await profileCurrency(owner)).toBe('USD');
  });

  it('is locked once trading has started', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/products', { name: 'Water', sku: 'W1', sellingPrice: '1000', initialStock: '5' });
    const preview = (await owner.get('/organization/base-currency/preview?currency=USD')).body.data;
    expect(preview).toMatchObject({ allowed: false, reason: expect.stringMatching(/stock movements already exist/) });
    const res = await owner.post('/organization/base-currency', { currency: 'USD', rate: usdKhr('4100') });
    expect(res.status).toBe(422);
    expect(await profileCurrency(owner)).toBe('KHR');
  });
});
