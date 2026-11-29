/** Regression test for audit finding F-12: segregation of duties on expense approval. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

describe('F-12 expense self-approval', () => {
  it('staff cannot approve their own expense by default; another approver can; a configured limit allows small ones; the owner may self-approve; all flagged', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/subscription/trials', { planCode: 'finance' })).status).toBe(201);
    const { client: accountant } = await createStaff(ctx, owner, ['accountant']);
    const cats = (await accountant.get('/finance/expense-categories')).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const expense = async (amount: string, extra: Record<string, unknown> = {}) =>
      accountant.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: `Supplies ${amount}`, payeeName: 'Shop', amount, ...extra });

    const big = (await expense('100000')).body.data;
    const self = await accountant.post(`/finance/expenses/${big.id}/decision`, { decision: 'approve' });
    expect(self.status, JSON.stringify(self.body)).toBe(403);
    expect(self.body.error.message).toMatch(/created/);
    // Pay-on-the-spot is a self-approval too.
    const spot = await expense('50000', { payNow: { cashAccountId: cash.id } });
    expect(spot.status).toBe(403);
    // A second person approves.
    expect((await owner.post(`/finance/expenses/${big.id}/decision`, { decision: 'approve' })).body.data.status).toBe('approved');

    // Owner sets a limit of 60,000: small own expenses are fine, larger still need a second person.
    expect((await owner.patch('/finance/settings', { expenseSelfApprovalLimit: '60000' })).status).toBe(200);
    const small = (await expense('60000')).body.data;
    expect((await accountant.post(`/finance/expenses/${small.id}/decision`, { decision: 'approve' })).status).toBe(200);
    const over = (await expense('60001')).body.data;
    expect((await accountant.post(`/finance/expenses/${over.id}/decision`, { decision: 'approve' })).body.error.message).toMatch(/only up to 60000/);

    // The owner has nobody above them: self-approval allowed and flagged.
    const mine = (await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Owner lunch', payeeName: 'Cafe', amount: '900000' })).body.data;
    expect((await owner.post(`/finance/expenses/${mine.id}/decision`, { decision: 'approve' })).status).toBe(200);

    const logs = (await owner.get('/audit-logs?entityType=expense')).body.data.filter((l: any) => l.action === 'expense.approved').map((l: any) => l.summary);
    expect(logs.some((s: string) => s.includes('self-approved within the 60000.0000 limit'))).toBe(true);
    expect(logs.some((s: string) => s.includes('self-approved by the owner'))).toBe(true);
    expect(logs.filter((s: string) => s.includes('self-approved'))).toHaveLength(2);
  });
});
