/** CRM & Customers: profiles on the Free plan, loyalty points as an add-on (docs/plans/crm-customers.md). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const ok = (r: { status: number; body: any }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.data;
};
const product = async (c: Client, price = '10000', stock = '100') =>
  ok(await c.post('/products', { name: `Item ${crypto.randomUUID().slice(0, 6)}`, sku: `SKU-${crypto.randomUUID().slice(0, 8)}`, sellingPrice: price, initialStock: stock }), 201);
const sell = (c: Client, body: Record<string, unknown>) => c.post('/sales', body);
const cash = (amount: string) => [{ method: 'cash', amount }];

describe('customer profiles on the Free plan', () => {
  let owner: Client;
  beforeAll(async () => {
    owner = await ctx.registerBusiness();
  });

  it('adds customers, refuses a phone number already in use, and finds them by name or digits', async () => {
    const dara = ok(await owner.post('/customers', { name: 'Sok Dara', phone: '012 345 678', email: 'dara@example.com', birthday: '1990-05-31', tags: ['VIP', 'wholesale'], notes: 'Prefers riel' }), 201);
    expect(dara).toMatchObject({ name: 'Sok Dara', phone: '012 345 678', tags: ['VIP', 'wholesale'], birthday: '1990-05-31', loyaltyPoints: 0 });
    // Same number written differently.
    const dup = await owner.post('/customers', { name: 'Someone else', phone: '012-345-678' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toContain('Sok Dara');
    ok(await owner.post('/customers', { name: 'Chan Vanna', phone: '098 111 222' }), 201);

    const byDigits = await owner.get('/customers?search=345678');
    expect(byDigits.body.data.map((c: any) => c.name)).toEqual(['Sok Dara']);
    expect((await owner.get('/customers?search=vanna')).body.meta.total).toBe(1);
    expect((await owner.get('/customers?tag=VIP')).body.data.map((c: any) => c.name)).toEqual(['Sok Dara']);
    expect(ok(await owner.get('/customers/tags'))).toEqual(expect.arrayContaining([{ tag: 'VIP', count: 1 }]));
    // Changing to a number another customer has is refused; keeping one's own number is fine.
    expect((await owner.patch(`/customers/${dara.id}`, { phone: '098111222' })).status).toBe(409);
    expect(ok(await owner.patch(`/customers/${dara.id}`, { phone: '012345678', notes: 'Prefers dollars' })).notes).toBe('Prefers dollars');
  });

  it('sells to a saved customer without Finance and shows their purchase history and statistics', async () => {
    const p = await product(owner, '5000');
    const kim = ok(await owner.post('/customers', { name: 'Kim Chea' }), 201);
    ok(await sell(owner, { customerId: kim.id, lines: [{ productId: p.id, quantity: '2' }], payments: cash('10000') }), 201);
    ok(await sell(owner, { customerId: kim.id, lines: [{ productId: p.id, quantity: '4' }], payments: cash('20000') }), 201);
    // Pay later still needs Finance.
    expect((await sell(owner, { customerId: kim.id, lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'credit', amount: '5000' }] })).status).toBe(402);

    const profile = ok(await owner.get(`/customers/${kim.id}`));
    expect(profile.stats).toMatchObject({ visits: 2, totalSpent: '30000.0000', averageBasket: '15000.0000' });
    expect(profile.stats.balanceDue).toBeUndefined();
    expect(profile.topProducts[0]).toMatchObject({ productId: p.id, quantity: '6.000000' });
    expect(profile.loyalty).toBeNull();
    const history = await owner.get(`/sales?customerId=${kim.id}`);
    expect(history.body.meta.total).toBe(2);
    // Finance's view of customers stays locked.
    expect((await owner.get('/finance/customers')).status).toBe(402);
    expect((await owner.get('/finance/reports/receivables-aging')).status).toBe(402);
  });

  it('imports customers all or nothing, and exports them', async () => {
    const csv = 'Name,Phone,Email,Birthday,Tags\nLim Sophea,011 222 333,,1988-01-02,"VIP; market"\nPen Rith,011222333,,,\n';
    const dry = ok(await owner.post('/customers/import', { csv, dryRun: true }));
    expect(dry.imported).toBe(false);
    expect(dry.errors).toEqual([{ line: 3, message: 'phone 011222333 is also on line 2' }]);
    const good = 'name,phone,tags\nLim Sophea,011 222 333,VIP;market\nPen Rith,011 999 888,\n';
    const done = ok(await owner.post('/customers/import', { csv: good }));
    expect(done).toMatchObject({ imported: true, create: 2, errors: [] });
    // A phone already in the business stops the whole file.
    const again = ok(await owner.post('/customers/import', { csv: 'name,phone\nNew Person,011-222-333\n' }));
    expect(again.imported).toBe(false);
    expect(again.errors[0].message).toContain('Lim Sophea');

    const res = await owner.get('/customers/export');
    expect(res.status).toBe(200);
    const text = res.body as string;
    expect(text.split('\r\n')[0]).toBe('name,phone,email,birthday,tags,notes,code,address,tax_id,points,visits,total_spent,last_visit');
    expect(text).toContain('Lim Sophea,011 222 333,,,"VIP, market"');
  });

  it('a cashier adds a customer at the till (name and phone only) but cannot edit profiles', async () => {
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    const c = ok(await cashier.post('/customers', { name: 'Walk-in Regular', phone: '015 000 111', notes: 'ignored', tags: ['x'] }), 201);
    expect(c).toMatchObject({ name: 'Walk-in Regular', phone: '015 000 111', notes: null, tags: [] });
    expect((await cashier.patch(`/customers/${c.id}`, { name: 'Changed' })).status).toBe(403);
    expect((await cashier.post('/customers/import', { csv: 'name\nA\n' })).status).toBe(403);
    expect((await cashier.get('/customers?search=walk-in')).body.meta.total).toBe(1);
  });
});

describe('loyalty points (CRM & Loyalty add-on)', () => {
  let owner: Client;
  let cashier: Client;
  let item: any;
  let customer: any;
  const points = async (id = customer.id) => ok(await owner.get(`/customers/${id}`)).customer.loyaltyPoints as number;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    item = await product(owner, '10000');
    customer = ok(await owner.post('/customers', { name: 'Loyal Customer', phone: '017 777 777' }), 201);
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
  });

  it('is a paid add-on', async () => {
    expect((await owner.get('/loyalty/settings')).status).toBe(402);
    const r = await sell(owner, { customerId: customer.id, redeemPoints: 10, lines: [{ productId: item.id, quantity: '1' }], payments: cash('10000') });
    expect(r.status).toBe(402);
    // Without the add-on a sale to a customer simply earns nothing.
    const s = ok(await sell(owner, { customerId: customer.id, lines: [{ productId: item.id, quantity: '1' }], payments: cash('10000') }), 201);
    expect(s.loyaltyPointsEarned).toBe(0);
  });

  it('earns points on the total once switched on', async () => {
    ok(await owner.post('/subscription/trials', { planCode: 'crm' }), 201);
    const suggested = ok(await owner.get('/loyalty/settings'));
    expect(suggested).toMatchObject({ enabled: false, spendPerPoint: '1000.0000', pointValue: '10.0000' });
    ok(await owner.put('/loyalty/settings', { enabled: true, spendPerPoint: '1000', pointValue: '10', minRedeemPoints: 50 }));

    const quote = ok(await owner.post('/sales/quote', { customerId: customer.id, lines: [{ productId: item.id, quantity: '3' }] }));
    expect(quote.loyalty).toMatchObject({ balance: 0, pointsToEarn: 30, maxRedeemPoints: 0, minRedeemPoints: 50 });
    const s = ok(await sell(cashier, { customerId: customer.id, lines: [{ productId: item.id, quantity: '3' }], payments: cash('30000') }), 201);
    expect(s.loyaltyPointsEarned).toBe(30);
    expect(await points()).toBe(30);
    // No customer, no points.
    const anon = ok(await sell(cashier, { lines: [{ productId: item.id, quantity: '1' }], payments: cash('10000') }), 201);
    expect(anon.loyaltyPointsEarned).toBe(0);
  });

  it('a cashier redeems points as a discount, within the balance and the minimum', async () => {
    ok(await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: 70, reason: 'Welcome bonus' }), 201);
    expect(await points()).toBe(100);
    const tooFew = await sell(cashier, { customerId: customer.id, redeemPoints: 40, lines: [{ productId: item.id, quantity: '1' }], payments: cash('10000') });
    expect(tooFew.status).toBe(422);
    expect(tooFew.body.error.message).toContain('At least 50');
    const tooMany = await sell(cashier, { customerId: customer.id, redeemPoints: 150, lines: [{ productId: item.id, quantity: '1' }], payments: cash('10000') });
    expect(tooMany.body.error.message).toContain('only 100 points');

    const quote = ok(await owner.post('/sales/quote', { customerId: customer.id, redeemPoints: 100, lines: [{ productId: item.id, quantity: '1' }] }));
    expect(quote).toMatchObject({ total: '9000.0000', discountTotal: '1000.0000' });
    expect(quote.loyalty).toMatchObject({ balance: 100, maxRedeemPoints: 100, redeemPoints: 100, redeemDiscount: '1000.0000', pointsToEarn: 9 });
    // The cashier has no discount permission, yet may use the customer's points.
    const s = ok(await sell(cashier, { customerId: customer.id, redeemPoints: 100, lines: [{ productId: item.id, quantity: '1' }], payments: cash('9000') }), 201);
    expect(s).toMatchObject({ total: '9000.0000', loyaltyPointsRedeemed: 100, loyaltyDiscount: '1000.0000', loyaltyPointsEarned: 9 });
    expect(await points()).toBe(9);
    // Points cannot cover more than is left to pay.
    ok(await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: 5000, reason: 'Test' }), 201);
    const capped = ok(await owner.post('/sales/quote', { customerId: customer.id, lines: [{ productId: item.id, quantity: '1' }] }));
    expect(capped.loyalty.maxRedeemPoints).toBe(1000);
    expect((await sell(cashier, { customerId: customer.id, redeemPoints: 1001, lines: [{ productId: item.id, quantity: '1' }], payments: cash('0') })).body.error.message).toContain('At most 1000');
    // A quote uses as many of the requested points as it can (the till asks for "all"); below the minimum it uses none.
    expect(ok(await owner.post('/sales/quote', { customerId: customer.id, redeemPoints: 99999, lines: [{ productId: item.id, quantity: '1' }] })).loyalty).toMatchObject({ redeemPoints: 1000, redeemDiscount: '10000.0000' });
    expect(ok(await owner.post('/sales/quote', { customerId: customer.id, redeemPoints: 10, lines: [{ productId: item.id, quantity: '1' }] })).loyalty.redeemPoints).toBe(0);
    ok(await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: -5000, reason: 'Undo test' }), 201);
    expect((await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: -5000, reason: 'Too many' })).status).toBe(422);
    expect((await cashier.post(`/customers/${customer.id}/loyalty/adjustments`, { points: 5, reason: 'x' })).status).toBe(403);
  });

  it('a void gives back used points and takes back earned ones; a refund takes back earned points in proportion', async () => {
    ok(await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: 91, reason: 'Top up' }), 201);
    expect(await points()).toBe(100);
    const s = ok(await sell(owner, { customerId: customer.id, redeemPoints: 100, lines: [{ productId: item.id, quantity: '2' }], payments: cash('19000') }), 201);
    expect(s.loyaltyPointsEarned).toBe(19);
    expect(await points()).toBe(19);
    ok(await owner.post(`/sales/${s.id}/void`, { reason: 'Wrong customer' }));
    expect(await points()).toBe(100);

    const big = ok(await sell(owner, { customerId: customer.id, lines: [{ productId: item.id, quantity: '4' }], payments: cash('40000') }), 201);
    expect(await points()).toBe(140);
    const line = big.lines[0].id;
    ok(await owner.post(`/sales/${big.id}/refunds`, { reason: 'Returned one', lines: [{ saleLineId: line, quantity: '1' }] }), 201);
    expect(await points()).toBe(130);
    ok(await owner.post(`/sales/${big.id}/refunds`, { reason: 'Returned the rest', lines: [{ saleLineId: line, quantity: '3' }] }), 201);
    expect(await points()).toBe(100);

    const history = await owner.get(`/customers/${customer.id}/loyalty?pageSize=50`);
    expect(history.status).toBe(200);
    const types = history.body.data.map((h: any) => `${h.type}:${h.points}`);
    expect(types.slice(0, 7)).toEqual(['earn_reversal:-30', 'earn_reversal:-10', 'earn:40', 'redeem_reversal:100', 'earn_reversal:-19', 'earn:19', 'redeem:-100']);
    expect(history.body.data[0]).toMatchObject({ balanceAfter: 100, saleNo: big.saleNo });
  });

  it('points spent at once by two sales cannot both go through', async () => {
    const results = await Promise.all(
      [1, 2].map(() => sell(owner, { customerId: customer.id, redeemPoints: 100, lines: [{ productId: item.id, quantity: '1' }], payments: cash('9000') })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await points()).toBe(9);
  });

  it('a sale paid entirely with points needs no money', async () => {
    ok(await owner.post(`/customers/${customer.id}/loyalty/adjustments`, { points: 991, reason: 'Make 1,000' }), 201);
    const s = ok(await sell(owner, { customerId: customer.id, redeemPoints: 1000, lines: [{ productId: item.id, quantity: '1' }], payments: cash('0') }), 201);
    expect(s).toMatchObject({ total: '0.0000', loyaltyPointsRedeemed: 1000, loyaltyPointsEarned: 0, changeDue: '0.0000' });
    expect(await points()).toBe(0);
  });
});
