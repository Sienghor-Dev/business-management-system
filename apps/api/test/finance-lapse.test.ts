/**
 * Regression test for audit finding F-04 (promoted from apps/api/audit/entitlement-lapse.audit.test.ts):
 * activity during a Finance lapse must still reach the ledger, while people stay read-only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

describe('F-04 Finance lapse and reactivation', () => {
  it('sales, refunds, voids and stock changes made while Finance is lapsed are in the ledger after reactivation', async () => {
    const owner = await ctx.registerBusiness();
    const admin = await ctx.registerBusiness({ email: `lapse-admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const sub = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
    expect(sub.status).toBe(201);
    const p = (await owner.post('/products', { name: 'Soap', sku: 'S1', sellingPrice: '5000' })).body.data;
    expect((await owner.post('/stock/operations', { type: 'opening', reason: 'open', lines: [{ productId: p.id, quantity: '10', unitCost: '3000' }] })).status).toBe(201);
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] })).status).toBe(201);

    // Lapse: Finance is read-only for people.
    expect((await admin.patch(`/platform/organizations/${owner.orgId}/subscriptions/${sub.body.data.id}`, { status: 'expired', note: 'Non-payment' })).status).toBe(200);
    expect((await owner.get('/finance/accounts')).status).toBe(200);
    const manual = await owner.post('/finance/journals', { entryDate: today(), description: 'x', lines: [] });
    expect(manual.status).toBe(402);

    // Free features keep working and are recorded: 3 sales, one refunded (restocked), one voided, a damage write-off.
    const sales = [];
    for (let i = 0; i < 3; i++) {
      const s = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] });
      expect(s.status).toBe(201);
      sales.push(s.body.data);
    }
    expect((await owner.post(`/sales/${sales[0].id}/refunds`, { reason: 'back', restock: true, method: 'cash', lines: [{ saleLineId: sales[0].lines[0].id, quantity: '1' }] })).status).toBe(201);
    expect((await owner.post(`/sales/${sales[1].id}/void`, { reason: 'mistake' })).status).toBe(200);
    expect((await owner.post('/stock/operations', { type: 'damage', reason: 'broken', lines: [{ productId: p.id, quantity: '1' }] })).status).toBe(201);

    // Reactivate
    const again = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const tb = (await owner.get('/finance/trial-balance')).body.data;
    expect(tb.balanced).toBe(true);
    const bal = (code: string) => {
      const r = tb.rows.find((x: any) => x.code === code);
      return r ? Number(r.closingDebit) - Number(r.closingCredit) : 0;
    };
    const stockValue = (await owner.get(`/products/${p.id}`)).body.data.balances.reduce((s: number, b: any) => s + Number(b.totalValue), 0);
    // 4 sales of 5,000 (one voided → reversed) and one refund of 5,000.
    expect({ revenue: -bal('4100'), returns: bal('4110'), cash: bal('1110') }).toEqual({ revenue: 15000, returns: 5000, cash: 10000 });
    // 10 opening − 4 sold + 1 voided back + 1 refunded back − 1 damaged = 7 units at 3,000.
    expect({ inventoryGl: bal('1300'), stockValue }).toEqual({ inventoryGl: 21000, stockValue: 21000 });

    // The close checklist reports no inventory difference.
    const period = (await owner.get('/finance/periods')).body.data.find((x: any) => x.startDate <= today() && x.endDate >= today());
    const checklist = (await owner.get(`/finance/periods/${period.id}/checklist`)).body.data.items;
    expect(checklist.find((i: any) => i.key === 'inventory')).toMatchObject({ status: 'ok' });
  });

  it('a business that never used Finance gets no ledger from its sales', async () => {
    const owner = await ctx.registerBusiness();
    const p = (await owner.post('/products', { name: 'Gum', sku: 'G', sellingPrice: '1000', initialStock: '5' })).body.data;
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })).status).toBe(201);
    const [fs] = await ctx.db.select().from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, owner.orgId!));
    expect(fs?.initializedAt ?? null).toBeNull();
    expect(await ctx.db.select().from(tables.journalEntries).where(eq(tables.journalEntries.organizationId, owner.orgId!))).toEqual([]);
  });
});
