/**
 * Upgrading from Free to Finance with stock already on hand.
 *
 * On Free, stock carries no cost (costed stock operations are locked; initial stock is received at
 * zero), so when Finance starts the ledger and the stock valuation agree at zero. The business then
 * values its stock in Opening balances → stock valuation, which brings the full value into the
 * ledger once, and later sales post cost of goods sold at that value.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let admin: Client;
beforeAll(async () => {
  ctx = await setupTestApp();
  admin = await ctx.registerBusiness({ email: `stock-upgrade-admin-${Date.now()}@example.com` });
  await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
});
afterAll(async () => ctx.close());

const activateFinance = async (owner: Client) => {
  const r = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
};
const sell = async (owner: Client, productId: string) =>
  expect((await owner.post('/sales', { lines: [{ productId, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] })).status).toBe(201);
async function books(owner: Client, productId: string) {
  const tb = (await owner.get('/finance/trial-balance')).body.data;
  const bal = (code: string) => {
    const r = tb.rows.find((x: any) => x.code === code);
    return r ? Number(r.closingDebit) - Number(r.closingCredit) : 0;
  };
  const stockValue = (await owner.get(`/products/${productId}`)).body.data.balances.reduce((s: number, b: any) => s + Number(b.totalValue), 0);
  return { balanced: tb.balanced as boolean, inventoryGl: bal('1300') || 0, stockValue, openingEquity: -bal('3900') || 0, revenue: -bal('4100') || 0, cogs: bal('5100') || 0 };
}
/** Free plan: 10 units entered (a cost price on the product does not value stock on Free), 1 sold. */
async function freeBusinessWithStock() {
  const owner = await ctx.registerBusiness();
  const p = (await owner.post('/products', { name: 'Rice 5kg', sku: `R-${Date.now()}`, sellingPrice: '5000', costPrice: '3000', initialStock: '10' })).body.data;
  await sell(owner, p.id);
  expect(Number((await owner.get(`/products/${p.id}`)).body.data.balances[0].quantity)).toBe(9);
  return { owner, p };
}

describe('upgrading to Finance with stock on hand', () => {
  it('Free stock is uncosted, so ledger and stock valuation agree (at zero) after activation', async () => {
    const { owner, p } = await freeBusinessWithStock();
    await activateFinance(owner);
    await sell(owner, p.id); // the first ledger activity happens inside this sale
    expect(await books(owner, p.id)).toEqual({ balanced: true, inventoryGl: 0, stockValue: 0, openingEquity: 0, revenue: 5000, cogs: 0 });
  });

  it('opening-balance stock valuation brings the value in once, and later sales cost at that value', async () => {
    const { owner, p } = await freeBusinessWithStock();
    await activateFinance(owner);
    const loc = (await owner.get(`/products/${p.id}`)).body.data.balances[0].locationId;
    const save = await owner.put('/finance/opening-balances', { asOfDate: '2026-01-01', lines: [], inventory: [{ productId: p.id, locationId: loc, unitCost: '3200' }] });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    const post = await owner.post('/finance/opening-balances/post', { balanceDifferenceToEquity: true });
    expect(post.status, JSON.stringify(post.body)).toBe(200);
    expect(await books(owner, p.id)).toMatchObject({ balanced: true, inventoryGl: 28800, stockValue: 28800, openingEquity: 28800 });

    await sell(owner, p.id);
    expect(await books(owner, p.id)).toMatchObject({ balanced: true, inventoryGl: 25600, stockValue: 25600, revenue: 5000, cogs: 3200 });
  });

  it('warns about uncosted stock until it is valued, with the remedy that still applies', async () => {
    const { owner, p } = await freeBusinessWithStock();
    await activateFinance(owner);
    const uncosted = async () => (await owner.get('/finance/inventory/uncosted')).body.data;
    const checklistItem = async () => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
      const period = (await owner.get('/finance/periods')).body.data.find((x: any) => x.startDate <= today && x.endDate >= today);
      return (await owner.get(`/finance/periods/${period.id}/checklist`)).body.data.items.find((i: any) => i.key === 'uncosted_stock');
    };

    // Ledger and stock agree at zero (the inventory check is green), but the stock has no cost.
    expect(await uncosted()).toMatchObject({ count: 1, openingBalancesPosted: false, products: [{ productId: p.id, name: 'Rice 5kg', quantity: expect.stringMatching(/^9/) }] });
    expect((await uncosted()).message).toMatch(/1 product in stock has no cost \(Rice 5kg\).*Opening balances → Inventory valuation/);
    expect(await checklistItem()).toMatchObject({ status: 'warning', detail: expect.stringMatching(/profit is overstated/) });

    const loc = (await owner.get(`/products/${p.id}`)).body.data.balances[0].locationId;
    expect((await owner.put('/finance/opening-balances', { asOfDate: '2026-01-01', lines: [], inventory: [{ productId: p.id, locationId: loc, unitCost: '3000' }] })).status).toBe(200);
    expect((await owner.post('/finance/opening-balances/post', { balanceDifferenceToEquity: true })).status).toBe(200);
    expect(await uncosted()).toMatchObject({ count: 0, products: [], message: null });
    expect(await checklistItem()).toMatchObject({ status: 'ok' });

    // New stock received without a cost after opening balances: the remedy is now a revaluation.
    await owner.post('/products', { name: 'Soap', sku: `S-${Date.now()}`, sellingPrice: '2000', initialStock: '4' });
    expect(await uncosted()).toMatchObject({ count: 1, openingBalancesPosted: true, message: expect.stringMatching(/Soap.*revalue/) });
  });

  it('is not shown to people without Finance access', async () => {
    const { owner } = await freeBusinessWithStock();
    expect((await owner.get('/finance/inventory/uncosted')).status).toBe(402);
  });
});
