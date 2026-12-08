import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

async function financeBusiness() {
  const owner = await ctx.registerBusiness();
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  const p = (await owner.post('/products', { name: 'TV', sku: 'TV1', sellingPrice: '100000' })).body.data;
  expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '60000' }] })).status).toBe(201);
  const customer = (await owner.post('/finance/customers', { name: 'Dara' })).body.data;
  return { owner, productId: p.id as string, customerId: customer.id as string };
}

describe('AUD-AR credit sales', () => {
  it('refunding an UNPAID credit sale must not pay out cash while the receivable stays open', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const sale = await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(sale.body.data.balanceDue).toBe('100000.0000');
    const refund = await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'returned', restock: true, method: 'cash', lines: [{ saleLineId: sale.body.data.lines[0].id, quantity: '1' }] });
    const after = (await owner.get(`/sales/${sale.body.data.id}`)).body.data;
    // Expected: either the refund is rejected/forced to credit the receivable, or balanceDue drops to 0.
    // A cash payout of 100,000 for goods never paid for, with the 100,000 still owed, is wrong.
    const cashPaidOut = refund.status === 201 && refund.body.data.method === 'cash';
    expect({ cashPaidOut, balanceDue: after.balanceDue }).not.toEqual({ cashPaidOut: true, balanceDue: '100000.0000' });
  });

  it('voiding a credit sale after the customer paid part of it must not strand the payment', async () => {
    const { owner, productId, customerId } = await financeBusiness();
    const sale = (await owner.post('/sales', { customerId, lines: [{ productId, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const pay = await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId: cash.id, amount: '40000' });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    const v = await owner.post(`/sales/${sale.id}/void`, { reason: 'mistake' });
    // Expected: a void is blocked once customer payments exist (refund instead), like it is for refunds.
    expect(v.status, JSON.stringify(v.body)).toBe(422);
  });
});
