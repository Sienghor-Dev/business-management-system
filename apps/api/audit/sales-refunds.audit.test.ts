import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

async function vatBusiness(currency: 'USD' | 'KHR' = 'USD') {
  const owner = await ctx.registerBusiness();
  if (currency === 'USD') {
    const o = await owner.post('/organization/onboarding', { baseCurrency: 'USD', timezone: 'Asia/Phnom_Penh', locationName: 'Main Store' });
    if (o.status !== 200) throw new Error(`onboarding: ${o.status} ${JSON.stringify(o.body)}`);
  }
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  const vat10 = (await owner.get('/finance/tax')).body.data.codes.find((c: any) => c.code === 'VAT10');
  expect((await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000001', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id })).status).toBe(200);
  return owner;
}

describe('AUD-SAL refunds — journal balance and rounding', () => {
  it('a partial refund on a discounted VAT line posts a balanced journal (USD, 2dp)', async () => {
    const owner = await vatBusiness('USD');
    const p = (await owner.post('/products', { name: 'Widget', sku: 'W1', sellingPrice: '5' })).body.data;
    expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '2' }] })).status).toBe(201);
    // 3 × 5.00 − 5.00 line discount = 10.00 net, VAT 1.00, total 11.00
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: '5' }], payments: [{ method: 'cash', amount: '11' }] });
    expect(sale.status).toBe(201);
    expect(sale.body.data.total).toBe('11.0000');
    const line = sale.body.data.lines[0];
    const refund = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'return one', restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] });
    // Expected: refund accepted (net + tax must equal the refunded amount)
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
  });

  it('three single-unit refunds of a line return the full line total', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/organization/onboarding', { baseCurrency: 'USD', timezone: 'Asia/Phnom_Penh', locationName: 'Main Store' })).status).toBe(200);
    const p = (await owner.post('/products', { name: 'Gadget', sku: 'G1', sellingPrice: '5', initialStock: '10' })).body.data;
    // 3 × 5.00 − 5.00 = 10.00 (no VAT, Free package)
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: '5' }], payments: [{ method: 'cash', amount: '10' }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const line = sale.body.data.lines[0];
    let refunded = 0;
    for (let i = 0; i < 3; i++) {
      const r = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: `r${i}`, restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      refunded += Math.round(Number(r.body.data.total) * 100);
    }
    const after = (await owner.get(`/sales/${sale.body.data.id}`)).body.data;
    // Expected: fully refunded sale returns exactly 10.00
    expect({ refundedCents: refunded, refundedTotal: after.refundedTotal }).toEqual({ refundedCents: 1000, refundedTotal: '10.0000' });
  });

  it('a partial refund on a discounted VAT line posts a balanced journal (KHR, default currency)', async () => {
    const owner = await vatBusiness('KHR');
    const p = (await owner.post('/products', { name: 'Rice 5kg', sku: 'R5', sellingPrice: '5000' })).body.data;
    expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '3000' }] })).status).toBe(201);
    // 3 × 5,000 − 5,000 discount = 10,000 net, VAT 1,000, total 11,000 KHR
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: '5000' }], payments: [{ method: 'cash', amount: '11000' }] });
    expect(sale.status).toBe(201);
    const refund = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'return one', restock: true, method: 'cash', lines: [{ saleLineId: sale.body.data.lines[0].id, quantity: '1' }] });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
  });
});
