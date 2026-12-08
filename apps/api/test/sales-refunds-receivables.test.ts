/**
 * Regression tests for audit 2026-11-29 findings F-01, F-02, F-07 and F-08
 * (promoted from apps/api/audit/sales-refunds.audit.test.ts and receivables.audit.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));

async function vatBusiness(currency: 'USD' | 'KHR') {
  const owner = await ctx.registerBusiness();
  if (currency === 'USD') expect((await owner.post('/organization/onboarding', { baseCurrency: 'USD', timezone: 'Asia/Phnom_Penh', locationName: 'Main Store' })).status).toBe(200);
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  const vat10 = (await owner.get('/finance/tax')).body.data.codes.find((c: any) => c.code === 'VAT10');
  expect((await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000001', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id })).status).toBe(200);
  return owner;
}

async function latestRefundEntry(owner: Client) {
  const list = (await owner.get('/finance/journals?sourceType=refund')).body.data;
  return byAccount((await owner.get(`/finance/journals/${list[0].id}`)).body.data);
}

async function trialBalance(owner: Client) {
  const tb = (await owner.get('/finance/trial-balance')).body.data;
  const bal = (code: string) => {
    const r = tb.rows.find((x: any) => x.code === code);
    return r ? Number(r.closingDebit) - Number(r.closingCredit) : 0;
  };
  return { balanced: tb.balanced as boolean, bal };
}

describe('F-01 / F-07 partial refunds', () => {
  for (const c of [
    { currency: 'USD' as const, price: '5', discount: '5', paid: '11', unitCost: '2', expect: { returns: 3.34, vat: 0.33, cash: -3.67 } },
    { currency: 'KHR' as const, price: '5000', discount: '5000', paid: '11000', unitCost: '3000', expect: { returns: 3334, vat: 333, cash: -3667 } },
  ]) {
    it(`partial refund of a discounted VAT line posts a balanced journal (${c.currency})`, async () => {
      const owner = await vatBusiness(c.currency);
      const p = (await owner.post('/products', { name: 'Widget', sku: 'W1', sellingPrice: c.price })).body.data;
      expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: c.unitCost }] })).status).toBe(201);
      // 3 × price − discount = 10.00 / 10,000 net, VAT 10 %, total 11.00 / 11,000
      const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: c.discount }], payments: [{ method: 'cash', amount: c.paid }] });
      expect(sale.status).toBe(201);
      const line = sale.body.data.lines[0];
      const refund = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'return one', restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] });
      expect(refund.status, JSON.stringify(refund.body)).toBe(201);
      expect(Number(refund.body.data.subtotal) + Number(refund.body.data.taxTotal)).toBeCloseTo(Number(refund.body.data.total), 6);
      const entry = await latestRefundEntry(owner);
      expect(entry['4110']).toBeCloseTo(c.expect.returns, 6);
      expect(entry['2210']).toBeCloseTo(c.expect.vat, 6);
      expect(entry['1110']).toBeCloseTo(c.expect.cash, 6);

      // Refund the remaining two units: the sale returns exactly its total, VAT is fully reversed.
      const rest = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'rest', restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '2' }] });
      expect(rest.status, JSON.stringify(rest.body)).toBe(201);
      const after = (await owner.get(`/sales/${sale.body.data.id}`)).body.data;
      expect(after.refundedTotal).toBe(after.total);
      const tb = await trialBalance(owner);
      expect(tb.balanced).toBe(true);
      expect(tb.bal('2210')).toBeCloseTo(0, 6); // output VAT of the sale fully reversed
      expect(tb.bal('1300')).toBeCloseTo(10 * Number(c.unitCost), 6); // all stock back at cost
    });
  }

  it('three single-unit refunds of a line return the full line total (no lost minor unit)', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/organization/onboarding', { baseCurrency: 'USD', timezone: 'Asia/Phnom_Penh', locationName: 'Main Store' })).status).toBe(200);
    const p = (await owner.post('/products', { name: 'Gadget', sku: 'G1', sellingPrice: '5', initialStock: '10' })).body.data;
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: '5' }], payments: [{ method: 'cash', amount: '10' }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const totals: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: `r${i}`, restock: true, method: 'cash', lines: [{ saleLineId: sale.body.data.lines[0].id, quantity: '1' }] });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      totals.push(r.body.data.total);
    }
    expect(totals).toEqual(['3.3300', '3.3300', '3.3400']);
    expect((await owner.get(`/sales/${sale.body.data.id}`)).body.data.refundedTotal).toBe('10.0000');
  });

  it('rejects the same sale line twice in one refund (would bypass the remaining-quantity check)', async () => {
    const owner = await ctx.registerBusiness();
    const p = (await owner.post('/products', { name: 'Pen', sku: 'PEN', sellingPrice: '1000', initialStock: '10' })).body.data;
    const sale = (await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3' }], payments: [{ method: 'cash', amount: '3000' }] })).body.data;
    const lineId = sale.lines[0].id;
    const r = await owner.post(`/sales/${sale.id}/refunds`, { reason: 'dup', restock: true, method: 'cash', lines: [{ saleLineId: lineId, quantity: '2' }, { saleLineId: lineId, quantity: '2' }] });
    expect(r.status).toBe(422);
    expect((await owner.get(`/sales/${sale.id}`)).body.data.refundedTotal).toBe('0.0000');
  });
});

async function financeBusiness() {
  const owner = await ctx.registerBusiness();
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  const p = (await owner.post('/products', { name: 'TV', sku: 'TV1', sellingPrice: '100000' })).body.data;
  expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '60000' }] })).status).toBe(201);
  const customer = (await owner.post('/finance/customers', { name: 'Dara' })).body.data;
  const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
  return { owner, productId: p.id as string, customerId: customer.id as string, cashAccountId: cash.id as string };
}

/** AR control account (1200) must equal Σ balance due of the customer's open sales. */
async function expectArReconciles(owner: Client, customerId: string, expected: number) {
  const tb = await trialBalance(owner);
  expect(tb.balanced).toBe(true);
  expect(tb.bal('1200')).toBeCloseTo(expected, 6);
  const customer = (await owner.get('/finance/customers')).body.data.find((c: any) => c.id === customerId);
  expect(Number(customer.balanceDue)).toBeCloseTo(expected, 6);
}

describe('F-02 refunds of credit sales', () => {
  it('refunding an UNPAID credit sale cancels the receivable and pays out no cash', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const sale = await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const refund = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'returned', restock: true, method: 'cash', lines: [{ saleLineId: sale.body.data.lines[0].id, quantity: '1' }] });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect(refund.body.data).toMatchObject({ total: '100000.0000', receivableCredit: '100000.0000' });
    const after = (await owner.get(`/sales/${sale.body.data.id}`)).body.data;
    expect(after).toMatchObject({ balanceDue: '0.0000', refundedTotal: '100000.0000' });
    const entry = await latestRefundEntry(owner);
    expect(entry['1200']).toBe(-100000);
    expect(entry['1110']).toBeUndefined(); // no cash left the till
    await expectArReconciles(owner, customerId, 0);
  });

  it('a partly paid credit sale: the refund first clears the balance due, only the paid part is refunded in cash', async () => {
    const { owner, productId, customerId, cashAccountId } = await financeBusiness();
    const sale = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    expect((await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId, amount: '40000' })).status).toBe(201);
    const refund = await owner.post(`/sales/${sale.id}/refunds`, { reason: 'returned', restock: true, method: 'cash', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }] });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect(refund.body.data.receivableCredit).toBe('60000.0000');
    const entry = await latestRefundEntry(owner);
    expect(entry['1200']).toBe(-60000);
    expect(entry['1110']).toBe(-40000);
    expect((await owner.get(`/sales/${sale.id}`)).body.data.balanceDue).toBe('0.0000');
    await expectArReconciles(owner, customerId, 0);
  });

  it('partial refund of an unpaid credit sale reduces the balance due by the refund', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const sale = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '2' }], payments: [{ method: 'credit', amount: '200000' }] })).body.data;
    const refund = await owner.post(`/sales/${sale.id}/refunds`, { reason: 'one back', restock: true, method: 'card', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }] });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect((await owner.get(`/sales/${sale.id}`)).body.data.balanceDue).toBe('100000.0000');
    await expectArReconciles(owner, customerId, 100000);
  });

  it('cash register expected cash counts only cash actually paid out by refunds', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const session = await owner.post('/finance/cash-sessions', { openingFloat: '10000' });
    expect(session.status, JSON.stringify(session.body)).toBe(201);
    const sale = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'cash', amount: '30000' }, { method: 'credit', amount: '70000' }] })).body.data;
    expect(sale).toMatchObject({ amountPaid: '30000.0000', balanceDue: '70000.0000' });
    expect((await owner.post(`/sales/${sale.id}/refunds`, { reason: 'returned', restock: true, method: 'cash', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }] })).status).toBe(201);
    const live = (await owner.get('/finance/cash-sessions/current')).body.data.live;
    // 10,000 float + 30,000 cash sale − 30,000 cash refund (the other 70,000 was credited to the receivable)
    expect(live.expectedCash).toBe('10000.0000');
  });
});

describe('F-08 voiding credit sales', () => {
  it('a credit sale cannot be voided once the customer has paid part of it', async () => {
    const { owner, productId, customerId, cashAccountId } = await financeBusiness();
    const sale = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    expect((await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId, amount: '40000' })).status).toBe(201);
    const v = await owner.post(`/sales/${sale.id}/void`, { reason: 'mistake' });
    expect(v.status, JSON.stringify(v.body)).toBe(422);
    expect(v.body.error.message).toMatch(/Refund the items/);
    expect((await owner.get(`/sales/${sale.id}`)).body.data.status).toBe('completed');
    await expectArReconciles(owner, customerId, 60000);
  });

  it('an unpaid credit sale, or one paid partly at the till, can still be voided the same day', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const unpaid = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    expect((await owner.post(`/sales/${unpaid.id}/void`, { reason: 'wrong customer' })).status).toBe(200);
    const mixed = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'cash', amount: '20000' }, { method: 'credit', amount: '80000' }] })).body.data;
    expect((await owner.post(`/sales/${mixed.id}/void`, { reason: 'wrong price' })).status).toBe(200);
    await expectArReconciles(owner, customerId, 0);
  });
});
