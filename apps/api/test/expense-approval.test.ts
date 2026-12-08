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
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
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

describe('Phase 8 approval policies', () => {
  async function business() {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const create = (client: typeof owner, amount: string, extra: Record<string, unknown> = {}) =>
      client.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: `Item ${amount}`, payeeName: 'Shop', amount, ...extra });
    return { owner, create };
  }
  const approve = (c: any, id: string) => c.post(`/finance/expenses/${id}/decision`, { decision: 'approve' });

  it('sole-owner self-approval stays supported under every policy, and is flagged on the expense and in the audit trail', async () => {
    const { owner, create } = await business();
    expect((await owner.patch('/finance/settings', { selfApprovalPolicy: 'sole_approver_only', expenseSecondApprovalThreshold: '100000' })).status).toBe(200);
    const e = (await create(owner, '500000')).body.data;
    const res = await approve(owner, e.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'approved', selfApproved: true });
    const log = (await owner.get('/audit-logs?entityType=expense')).body.data.find((l: any) => l.action === 'expense.approved');
    expect(log.summary).toMatch(/second approval waived: no other approver.*self-approved by the owner as the sole approver/);
    expect(log.changes).toMatchObject({ selfApproval: true, approvalLevel: 'second_waived_sole_approver' });
  });

  it("'sole_approver_only' refuses self-approval (owner included) once another approver exists; the default policy keeps it", async () => {
    const { owner, create } = await business();
    const { client: accountant } = await createStaff(ctx, owner, ['accountant']);
    const mine = (await create(owner, '10000')).body.data;
    expect((await owner.patch('/finance/settings', { selfApprovalPolicy: 'sole_approver_only', expenseSelfApprovalLimit: '50000' })).status).toBe(200);
    const refused = await approve(owner, mine.id);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/another approver/);
    const staffOwn = (await create(accountant, '10000')).body.data; // within the staff limit, but policy forbids it
    expect((await approve(accountant, staffOwn.id)).status).toBe(403);
    expect((await approve(accountant, mine.id)).body.data).toMatchObject({ status: 'approved', selfApproved: false });
    expect((await owner.patch('/finance/settings', { selfApprovalPolicy: 'allowed' })).status).toBe(200);
    expect((await approve(owner, (await create(owner, '20000')).body.data.id)).body.data.selfApproved).toBe(true);
  });

  it('second-approval threshold: two different approvers at or above it; below it one is enough; the same person cannot approve twice', async () => {
    const { owner, create } = await business();
    const { client: accountant } = await createStaff(ctx, owner, ['accountant']);
    expect((await owner.patch('/finance/settings', { expenseSecondApprovalThreshold: '1000000' })).status).toBe(200);
    expect((await owner.patch('/finance/settings', { expenseSecondApprovalThreshold: '0' })).status).toBe(422);

    const below = (await create(owner, '999999')).body.data;
    expect((await approve(accountant, below.id)).body.data.status).toBe('approved');

    const big = (await create(owner, '1000000')).body.data;
    const first = await approve(accountant, big.id);
    expect(first.body.data).toMatchObject({ status: 'pending_approval', firstApprovedBy: expect.any(String), journalEntryId: null });
    expect((await approve(accountant, big.id)).status).toBe(403); // same person again
    const second = await approve(owner, big.id); // the creator as second approver: owner self-approval, allowed by default and flagged
    expect(second.body.data).toMatchObject({ status: 'approved', selfApproved: true, journalEntryId: expect.any(String) });
    const logs = (await owner.get('/audit-logs?entityType=expense')).body.data.filter((l: any) => l.entityId === big.id).map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(['expense.first_approval', 'expense.approved']));

    // Paying on the spot is impossible when a second approver is required.
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const spot = await create(owner, '2000000', { payNow: { cashAccountId: cash.id } });
    expect(spot.status).toBe(422);
    expect(spot.body.error.message).toMatch(/second approver/);

    // Rejecting or editing after a first approval starts over.
    const again = (await create(owner, '3000000')).body.data;
    await approve(accountant, again.id);
    expect((await owner.post(`/finance/expenses/${again.id}/decision`, { decision: 'reject', reason: 'wrong amount' })).body.data.firstApprovedBy).toBeNull();
  });
});
