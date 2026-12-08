import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));
async function entries(c: Client, sourceType: string) {
  const list = (await c.get(`/finance/journals?sourceType=${sourceType}`)).body.data;
  return Promise.all(list.map((j: any) => c.get(`/finance/journals/${j.id}`).then((r) => r.body.data)));
}

describe('Scenario C — purchase and inventory costing', () => {
  let owner: Client;
  let supplierId: string;
  let productId: string;
  let purchaseId: string;

  it('activates Finance and creates a supplier', async () => {
    owner = await ctx.registerBusiness({ businessName: 'Costing Co' });
    await owner.post('/subscription/trials', { planCode: 'business' });
    const s = await owner.post('/finance/suppliers', { name: 'Angkor Beverages', taxId: 'K009-1', paymentTermsDays: 30 });
    expect(s.status).toBe(201);
    supplierId = s.body.data.id;
    productId = (await owner.post('/products', { name: 'Cola', sku: 'COLA', sellingPrice: '2500' })).body.data.id;
  });

  it('records 10 units at 1,000 and receives them: stock 10, value 10,000, Dr Inventory / Cr AP', async () => {
    const p = await owner.post('/finance/purchases', { supplierId, purchaseDate: today(), supplierInvoiceNo: 'INV-77', lines: [{ productId, quantity: '10', unitCost: '1000' }] });
    expect(p.status).toBe(201);
    expect(p.body.data).toMatchObject({ status: 'draft', total: '10000.0000' });
    purchaseId = p.body.data.id;
    // Drafts do not touch stock or the ledger.
    expect((await owner.get(`/products/${productId}`)).body.data.balances).toHaveLength(0);
    const posted = await owner.post(`/finance/purchases/${purchaseId}/post`, { receive: 'all' });
    expect(posted.status).toBe(200);
    expect(posted.body.data).toMatchObject({ status: 'posted', receiptStatus: 'received', paymentStatus: 'unpaid', balanceDue: '10000.0000' });
    const product = (await owner.get(`/products/${productId}`)).body.data;
    expect(product.balances[0]).toMatchObject({ quantity: '10.000000', averageCost: '1000.00000000', totalValue: '10000.0000' });
    expect(product.lastPurchaseCost).toBe('1000.0000');
    const [entry] = await entries(owner, 'purchase');
    expect(byAccount(entry)).toEqual({ '1300': 10000, '2100': -10000 });
    expect(entry.lines.find((l: any) => l.accountCode === '2100').partyId).toBe(supplierId);
    expect((await owner.post(`/finance/purchases/${purchaseId}/post`, { receive: 'all' })).status).toBe(409);
  });

  it('moving average: a second purchase at 1,600 with freight and VAT', async () => {
    const vat10 = (await owner.get('/finance/tax')).body.data.codes.find((c: any) => c.code === 'VAT10');
    const p = (await owner.post('/finance/purchases', {
      supplierId, purchaseDate: today(), lines: [{ productId, quantity: '10', unitCost: '1500', taxCodeId: vat10.id }], additionalCosts: [{ description: 'Freight', amount: '1000' }],
    })).body.data;
    expect(p).toMatchObject({ total: '17500.0000', taxTotal: '1500.0000' });
    expect(p.lines[0].landedUnitCostBase).toBe('1600.00000000');
    await owner.post(`/finance/purchases/${p.id}/post`, { receive: 'all' });
    const product = (await owner.get(`/products/${productId}`)).body.data;
    expect(product.balances[0]).toMatchObject({ quantity: '20.000000', averageCost: '1300.00000000', totalValue: '26000.0000' });
    const purchaseEntries = await entries(owner, 'purchase');
    const second = purchaseEntries.find((e: any) => e.sourceRef === p.purchaseNo);
    expect(byAccount(second)).toEqual({ '1300': 16000, '1410': 1500, '2100': -17500 });
  });

  it('COGS uses the moving average, never the latest purchase price', async () => {
    const sale = (await owner.post('/sales', { lines: [{ productId, quantity: '5' }], payments: [{ method: 'cash', amount: '12500' }] })).body.data;
    expect(sale.lines[0].costTotal).toBe('6500.0000'); // 5 × 1,300 (not 5 × 1,600)
  });

  it('partial receipts park unreceived goods in transit until they arrive', async () => {
    const p = (await owner.post('/finance/purchases', { supplierId, purchaseDate: today(), lines: [{ productId, quantity: '10', unitCost: '1300' }] })).body.data;
    await owner.post(`/finance/purchases/${p.id}/post`, { receive: 'partial', lines: [{ purchaseLineId: p.lines[0].id, quantity: '4' }] });
    let detail = (await owner.get(`/finance/purchases/${p.id}`)).body.data;
    expect(detail.receiptStatus).toBe('partial');
    const entry = (await entries(owner, 'purchase')).find((e: any) => e.sourceRef === p.purchaseNo);
    expect(byAccount(entry)).toEqual({ '1300': 5200, '1310': 7800, '2100': -13000 });
    expect((await owner.post(`/finance/purchases/${p.id}/receive`, { lines: [{ purchaseLineId: p.lines[0].id, quantity: '7' }] })).status).toBe(422);
    await owner.post(`/finance/purchases/${p.id}/receive`, { lines: [{ purchaseLineId: p.lines[0].id, quantity: '6' }] });
    detail = (await owner.get(`/finance/purchases/${p.id}`)).body.data;
    expect(detail.receiptStatus).toBe('received');
    const [receiptEntry] = await entries(owner, 'purchase_receipt');
    expect(byAccount(receiptEntry)).toEqual({ '1300': 7800, '1310': -7800 });
  });

  it('partial payment, then full; purchase return with price variance', async () => {
    const pay1 = await owner.post(`/finance/purchases/${purchaseId}/payments`, { paymentDate: today(), cashAccountId: (await cashAccount(owner)).id, amount: '4000' });
    expect(pay1.body.data).toMatchObject({ paymentStatus: 'partial', balanceDue: '6000.0000' });
    expect((await owner.post(`/finance/purchases/${purchaseId}/payments`, { paymentDate: today(), cashAccountId: (await cashAccount(owner)).id, amount: '7000' })).status).toBe(422);
    const ret = await owner.post(`/finance/purchases/${purchaseId}/returns`, { returnDate: today(), reason: 'Expired stock', lines: [{ purchaseLineId: pay1.body.data.lines[0].id, quantity: '2' }] });
    expect(ret.status).toBe(200);
    expect(ret.body.data).toMatchObject({ returnedTotal: '2000.0000', balanceDue: '4000.0000' });
    const [retEntry] = await entries(owner, 'purchase_return');
    const avg = Number((await owner.get(`/products/${productId}`)).body.data.balances[0].averageCost);
    const b = byAccount(retEntry);
    expect(b['2100']).toBe(2000);
    expect(b['1300']).toBeCloseTo(-2 * avg, 2);
    expect(b['2100'] + b['1300'] + (b['5200'] ?? 0)).toBeCloseTo(0, 4);
    const pay2 = await owner.post(`/finance/purchases/${purchaseId}/payments`, { paymentDate: today(), cashAccountId: (await cashAccount(owner)).id, amount: '4000' });
    expect(pay2.body.data).toMatchObject({ paymentStatus: 'paid', balanceDue: '0.0000' });
  });

  it('USD bill paid at a different rate books an exchange difference', async () => {
    await owner.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4000', rateDate: '2020-01-01' });
    const p = (await owner.post('/finance/purchases', { supplierId, purchaseDate: today(), currency: 'USD', exchangeRate: '4000', lines: [{ productId, quantity: '10', unitCost: '1' }] })).body.data;
    expect(p).toMatchObject({ total: '10.0000', totalBase: '40000.0000' });
    await owner.post(`/finance/purchases/${p.id}/post`, { receive: 'all' });
    const paid = await owner.post(`/finance/purchases/${p.id}/payments`, { paymentDate: today(), cashAccountId: (await cashAccount(owner)).id, amount: '10', exchangeRate: '4100' });
    expect(paid.body.data.paymentStatus).toBe('paid');
    const payEntries = await entries(owner, 'bill_payment');
    const fxEntry = payEntries.find((e: any) => e.lines.some((l: any) => l.accountCode === '7100'));
    expect(byAccount(fxEntry)).toEqual({ '2100': 40000, '1110': -41000, '7100': 1000 });
  });

  it('the books stay balanced and inventory ledger = stock valuation', async () => {
    const tb = (await owner.get('/finance/trial-balance')).body.data;
    expect(tb.balanced).toBe(true);
    const inv = tb.rows.find((r: any) => r.code === '1300');
    const stock = (await owner.get('/stock/summary')).body.data;
    expect(Number(inv.closingDebit)).toBeCloseTo(Number(stock.totalValue), 4);
    const transit = tb.rows.find((r: any) => r.code === '1310');
    expect([transit.closingDebit, transit.closingCredit]).toEqual(['0.0000', '0.0000']); // nothing left in transit
  });

  it('inventory staff cannot see costs; purchasing permissions are enforced', async () => {
    const roles = (await owner.get('/roles')).body.data;
    const email = `inv-${Date.now()}@example.com`;
    await owner.post('/users', { name: 'Inv', email, temporaryPassword: 'temporary-pass-1', roleIds: [roles.find((r: any) => r.templateKey === 'inventory_staff').id] });
    const staff = await ctx.signIn(email, 'temporary-pass-1', owner.orgId!);
    await staff.post('/me/password', { currentPassword: 'temporary-pass-1', newPassword: 'correct-horse-battery-staple' });
    expect((await staff.get('/finance/purchases')).status).toBe(403);
    const product = (await staff.get(`/products/${productId}`)).body.data;
    expect(product.lastPurchaseCost).toBeUndefined();
    expect(product.balances[0].averageCost).toBeUndefined();
  });
});

async function cashAccount(c: Client) {
  const accts = (await c.get('/finance/cash-accounts')).body.data ?? [];
  return accts.find((a: any) => a.accountKind === 'cash') ?? (await c.get('/finance/accounts')).body.data[0];
}
