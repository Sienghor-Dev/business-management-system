import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

async function stockOf(c: Client, productId: string) {
  const p = await c.get(`/products/${productId}`);
  return p.body.data.balances.reduce((s: number, b: any) => s + Number(b.quantity), 0);
}

describe('Scenario A — Free package journey', () => {
  let owner: Client;
  let productId: string;
  let saleId: string;

  it('creates a category and a product with a selling price', async () => {
    owner = await ctx.registerBusiness({ businessName: 'Coca Corner' });
    const cat = await owner.post('/categories', { name: 'Drinks' });
    expect(cat.status).toBe(201);
    const product = await owner.post('/products', { name: 'Coca-Cola 330ml', sku: 'COKE-330', sellingPrice: '2500', categoryId: cat.body.data.id, minStock: '5' });
    expect(product.status).toBe(201);
    expect(product.body.data.sellingPrice).toBe('2500.0000');
    expect(product.body.data.lastPurchaseCost).toBeUndefined(); // cost fields hidden in Free
    productId = product.body.data.id;
  });

  it('receives 20 units into stock', async () => {
    const res = await owner.post('/stock/operations', { type: 'receipt', reason: 'Delivery from distributor', reference: 'DN-1001', lines: [{ productId, quantity: '20' }] });
    expect(res.status).toBe(201);
    expect(await stockOf(owner, productId)).toBe(20);
  });

  it('sells 3 units and leaves 17', async () => {
    const res = await owner.post('/sales', { lines: [{ productId, quantity: '3' }], payments: [{ method: 'cash', amount: '10000' }] });
    expect(res.status).toBe(201);
    saleId = res.body.data.id;
    expect(res.body.data.total).toBe('7500.0000');
    expect(res.body.data.changeDue).toBe('2500.0000');
    expect(res.body.data.saleNo).toBe('SAL-000001');
    expect(await stockOf(owner, productId)).toBe(17);
  });

  it('produces a receipt and a sales record with cashier information', async () => {
    const r = await owner.get(`/sales/${saleId}/receipt`);
    expect(r.status).toBe(200);
    expect(r.body.data.business.name).toBe('Coca Corner');
    expect(r.body.data.sale.lines[0]).toMatchObject({ productName: 'Coca-Cola 330ml', quantity: '3.000000', lineTotal: '7500.0000' });
    expect(r.body.data.sale.lines[0].costTotal).toBeUndefined();
    expect(r.body.data.sale.cashierName).toBeTruthy();
    const list = await owner.get('/sales');
    expect(list.body.meta.total).toBe(1);
  });

  it('reports stock and sales correctly', async () => {
    const inv = await owner.get('/reports/inventory/current');
    expect(inv.body.data[0]).toMatchObject({ sku: 'COKE-330', on_hand: '17.000000', status: 'ok' });
    const summary = await owner.get('/reports/sales/summary');
    expect(summary.body.data).toHaveLength(1);
    expect(summary.body.data[0]).toMatchObject({ transactions: 1, total_sales: '7500.0000', net_sales: '7500.0000' });
    const productSales = await owner.get('/reports/sales/products');
    expect(productSales.body.data[0]).toMatchObject({ sku: 'COKE-330', quantity_sold: '3.000000' });
    const movements = await owner.get(`/stock/movements?productId=${productId}`);
    expect(movements.body.data.map((m: any) => [m.type, m.quantity, m.quantityAfter])).toEqual([
      ['sale', '-3.000000', '17.000000'],
      ['receipt', '20.000000', '20.000000'],
    ]);
    const csv = await owner.get('/reports/sales/summary?format=csv');
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/);
    const dash = await owner.get('/dashboard');
    expect(dash.body.data.todaySales).toMatchObject({ transactions: 1, netSales: '7500.0000' });
    expect(dash.body.data.inventory.products).toBe(1);
  });

  it('refunds 1 unit with restock, then blocks voiding a refunded sale', async () => {
    const sale = (await owner.get(`/sales/${saleId}`)).body.data;
    const refund = await owner.post(`/sales/${saleId}/refunds`, { reason: 'Dented can', restock: true, method: 'cash', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }] });
    expect(refund.status).toBe(201);
    expect(refund.body.data.total).toBe('2500.0000');
    expect(await stockOf(owner, productId)).toBe(18);
    const over = await owner.post(`/sales/${saleId}/refunds`, { reason: 'Too many', restock: true, method: 'cash', lines: [{ saleLineId: sale.lines[0].id, quantity: '3' }] });
    expect(over.status).toBe(422);
    expect((await owner.post(`/sales/${saleId}/void`, { reason: 'Mistake' })).status).toBe(422);
    const summary = await owner.get('/reports/sales/summary');
    expect(summary.body.data[0]).toMatchObject({ refunds: '2500.0000', net_sales: '5000.0000' });
  });

  it('voids a same-day sale and restores stock; completed sales are never deleted', async () => {
    const res = await owner.post('/sales', { lines: [{ productId, quantity: '2' }], payments: [{ method: 'card', amount: '5000' }] });
    expect(await stockOf(owner, productId)).toBe(16);
    const v = await owner.post(`/sales/${res.body.data.id}/void`, { reason: 'Customer changed mind' });
    expect(v.status).toBe(200);
    expect(v.body.data.status).toBe('voided');
    expect(await stockOf(owner, productId)).toBe(18);
    expect((await owner.post(`/sales/${res.body.data.id}/void`, { reason: 'again' })).status).toBe(409);
  });

  it('prevents overselling by default and rolls back the whole sale', async () => {
    const water = (await owner.post('/products', { name: 'Water 500ml', sku: 'WATER-500', sellingPrice: '1000', initialStock: '2' })).body.data;
    const res = await owner.post('/sales', {
      lines: [{ productId, quantity: '1' }, { productId: water.id, quantity: '5' }],
      payments: [{ method: 'cash', amount: '50000' }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(owner, productId)).toBe(18); // Coca-Cola line not deducted
    expect(await stockOf(owner, water.id)).toBe(2);
    expect((await owner.get('/sales?status=all')).body.meta.total).toBe(2);
  });

  it('allows negative stock only after an authorized policy change (audited)', async () => {
    const p = (await owner.post('/products', { name: 'Ice', sku: 'ICE-1', sellingPrice: '500' })).body.data;
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '500' }] })).status).toBe(422);
    expect((await owner.patch('/organization/settings', { allowNegativeStock: true })).status).toBe(200);
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '500' }] })).status).toBe(201);
    expect(await stockOf(owner, p.id)).toBe(-1);
    await owner.patch('/organization/settings', { allowNegativeStock: false });
    const logs = await owner.get('/audit-logs?search=negative');
    expect(logs.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('services do not touch stock; inactive products cannot be sold', async () => {
    const svc = (await owner.post('/products', { name: 'Gift wrapping', sku: 'SVC-WRAP', sellingPrice: '1500', productType: 'service' })).body.data;
    expect(svc.trackInventory).toBe(false);
    expect((await owner.post('/sales', { lines: [{ productId: svc.id, quantity: '2' }], payments: [{ method: 'cash', amount: '3000' }] })).status).toBe(201);
    await owner.post(`/products/${svc.id}/deactivate`);
    expect((await owner.post('/sales', { lines: [{ productId: svc.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1500' }] })).status).toBe(422);
  });

  it('replays an idempotent sale instead of selling twice', async () => {
    const body = { lines: [{ productId, quantity: '1' }], payments: [{ method: 'cash', amount: '2500' }] };
    const a = await owner.post('/sales', body, { 'idempotency-key': 'pos-1-abc' });
    const b = await owner.post('/sales', body, { 'idempotency-key': 'pos-1-abc' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await stockOf(owner, productId)).toBe(17);
  });
});

describe('discounts, counts, import, variants and permissions', () => {
  it('cashiers cannot discount or adjust stock; managers can', async () => {
    const owner = await ctx.registerBusiness();
    const p = (await owner.post('/products', { name: 'Snack', sku: 'SNK', sellingPrice: '2000', initialStock: '10' })).body.data;
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    const disc = await cashier.post('/sales', { lines: [{ productId: p.id, quantity: '1', discountAmount: '500' }], payments: [{ method: 'cash', amount: '1500' }] });
    expect(disc.status).toBe(403);
    const price = await cashier.post('/sales', { lines: [{ productId: p.id, quantity: '1', unitPrice: '1' }], payments: [{ method: 'cash', amount: '1' }] });
    expect(price.status).toBe(403);
    expect((await cashier.post('/stock/operations', { type: 'adjustment', reason: 'x', lines: [{ productId: p.id, quantity: '-5' }] })).status).toBe(403);
    expect((await cashier.patch(`/products/${p.id}`, { sellingPrice: '1' })).status).toBe(403);
    expect((await cashier.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '2000' }] })).status).toBe(201);
    const { client: manager } = await createStaff(ctx, owner, ['manager']);
    const ok = await manager.post('/sales', { lines: [{ productId: p.id, quantity: '2' }], orderDiscount: '1000', payments: [{ method: 'cash', amount: '3000' }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.total).toBe('3000.0000');
    // Cashier sees only own sales
    expect((await cashier.get('/sales')).body.meta.total).toBe(1);
    expect((await manager.get('/sales')).body.meta.total).toBe(2);
    expect((await cashier.get(`/sales/${ok.body.data.id}`)).status).toBe(404);
  });

  it('inventory staff can receive and count but not approve counts', async () => {
    const owner = await ctx.registerBusiness();
    const p = (await owner.post('/products', { name: 'Rice 5kg', sku: 'RICE-5', sellingPrice: '25000', initialStock: '10' })).body.data;
    const { client: staff } = await createStaff(ctx, owner, ['inventory_staff']);
    expect((await staff.post('/stock/operations', { type: 'receipt', reason: 'delivery', lines: [{ productId: p.id, quantity: '5' }] })).status).toBe(201);
    const count = await staff.post('/stock/counts', {});
    expect(count.status).toBe(201);
    expect((await staff.put(`/stock/counts/${count.body.data.id}/lines`, { lines: [{ productId: p.id, countedQuantity: '13' }] })).status).toBe(200);
    expect((await staff.post(`/stock/counts/${count.body.data.id}/complete`)).status).toBe(403);
    // A sale happens during the count: the variance is computed at completion.
    await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '25000' }] });
    const done = await owner.post(`/stock/counts/${count.body.data.id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data.totalVariance).toBe('-1');
    const detail = (await owner.get(`/products/${p.id}`)).body.data;
    expect(detail.balances[0].quantity).toBe('13.000000');
    const mv = await owner.get(`/stock/movements?productId=${p.id}&type=count_adjustment`);
    expect(mv.body.data[0]).toMatchObject({ quantity: '-1.000000' });
  });

  it('imports products from CSV with a dry run, then creates categories from paths', async () => {
    const owner = await ctx.registerBusiness();
    const csv = 'name,sku,selling_price,category,unit,min_stock\nFanta,FANTA-330,2500,Drinks > Soft Drinks,pcs,6\nBread,BREAD-1,3000,Bakery,,\n';
    const dry = await owner.post('/products/import', { csv, dryRun: true });
    expect(dry.body.data).toMatchObject({ create: 2, imported: false, errors: [] });
    expect((await owner.get('/products')).body.meta.total).toBe(0);
    const real = await owner.post('/products/import', { csv });
    expect(real.body.data.imported).toBe(true);
    const cats = (await owner.get('/categories')).body.data;
    expect(cats.map((c: any) => c.name).sort()).toEqual(['Bakery', 'Drinks', 'Soft Drinks']);
    const bad = await owner.post('/products/import', { csv: 'name,sku,selling_price\nX,FANTA-330,1\n' });
    expect(bad.body.data.errors[0].message).toMatch(/already exists/);
  });

  it('variants are stocked and sold individually; parents cannot be sold', async () => {
    const owner = await ctx.registerBusiness();
    const shirt = (await owner.post('/products', { name: 'T-Shirt', sku: 'TS', sellingPrice: '30000' })).body.data;
    const v = await owner.post(`/products/${shirt.id}/variants`, { variants: [{ sku: 'TS-M', attributes: { size: 'M' } }, { sku: 'TS-L', attributes: { size: 'L' }, sellingPrice: '32000' }] });
    expect(v.status).toBe(201);
    const [m, l] = v.body.data;
    expect(l.sellingPrice).toBe('32000.0000');
    expect((await owner.post('/stock/operations', { type: 'receipt', reason: 'x', lines: [{ productId: shirt.id, quantity: '1' }] })).status).toBe(422);
    await owner.post('/stock/operations', { type: 'receipt', reason: 'x', lines: [{ productId: m.id, quantity: '4' }] });
    expect((await owner.post('/sales', { lines: [{ productId: shirt.id, quantity: '1' }], payments: [{ method: 'cash', amount: '30000' }] })).status).toBe(422);
    expect((await owner.post('/sales', { lines: [{ productId: m.id, quantity: '1' }], payments: [{ method: 'cash', amount: '30000' }] })).status).toBe(201);
  });

  it('accepts USD cash at a stored exchange rate', async () => {
    const owner = await ctx.registerBusiness();
    const p = (await owner.post('/products', { name: 'Coffee', sku: 'COF', sellingPrice: '8200', initialStock: '5' })).body.data;
    const noRate = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '2', currency: 'USD' }] });
    expect(noRate.status).toBe(422);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
    expect((await owner.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4100', rateDate: today })).status).toBe(201);
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '2', currency: 'USD' }] });
    expect(sale.status).toBe(201);
    expect(sale.body.data.payments[0]).toMatchObject({ currency: 'USD', amount: '2.0000', exchangeRate: '4100.0000000000', amountApplied: '8200.0000' });
  });
});
