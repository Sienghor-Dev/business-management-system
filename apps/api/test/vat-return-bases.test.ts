/** Regression test for audit finding F-13: the tax summary reports VAT return bases per treatment. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

describe('F-13 VAT return bases', () => {
  it('reports standard, zero-rated and exempt turnover net of refunds, and purchase bases, alongside VAT amounts', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const codes = (await owner.get('/finance/tax')).body.data.codes;
    const code = (c: string) => codes.find((x: any) => x.code === c).id;
    expect((await owner.put('/finance/tax/profile', { taxpayerClass: 'medium', vatRegistered: true, vatNumber: 'K001-900000002', pricesIncludeTax: false, defaultSalesTaxCodeId: code('VAT10') })).status).toBe(200);
    const product = async (sku: string, taxCode: string, price: string) => (await owner.post('/products', { name: sku, sku, sellingPrice: price, initialStock: '20', taxCodeId: code(taxCode) })).body.data;
    const std = await product('STD', 'VAT10', '10000');
    const exp = await product('EXP', 'VAT0', '20000');
    const exm = await product('EXM', 'EXEMPT', '5000');
    const sale = await owner.post('/sales', {
      lines: [{ productId: std.id, quantity: '3' }, { productId: exp.id, quantity: '1' }, { productId: exm.id, quantity: '2' }],
      payments: [{ method: 'cash', amount: '63000' }],
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(sale.body.data.total).toBe('63000.0000'); // 30,000 + 3,000 VAT + 20,000 + 10,000
    const stdLine = sale.body.data.lines.find((l: any) => l.productId === std.id);
    expect((await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'one back', restock: true, method: 'cash', lines: [{ saleLineId: stdLine.id, quantity: '1' }] })).status).toBe(201);
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const e = (await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Repairs', payeeName: 'Fixer', amount: '100000', taxCodeId: code('VAT10') })).body.data;
    expect((await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'approve' })).status).toBe(200);

    const r = (await owner.get(`/finance/reports/tax-summary?from=${today().slice(0, 7)}-01&to=${today()}`)).body.data;
    expect(r.salesBasesByTreatment).toEqual({ standard: '20000.0000', zero_rated: '20000.0000', exempt: '10000.0000', out_of_scope: '0.0000' });
    expect(r.turnover).toBe('50000.0000');
    expect(r.purchaseBasesByTreatment.standard).toBe('100000.0000');
    const salesStd = r.bases.find((b: any) => b.side === 'sales' && b.code === 'VAT10');
    expect({ base: salesStd.base, tax: salesStd.tax }).toEqual({ base: '20000.0000', tax: '2000.0000' });
    // The bases agree with the VAT posted to the ledger.
    expect(r.outputVat).toBe('2000.0000');
    expect(r.inputVat).toBe('10000.0000');
  });
});
