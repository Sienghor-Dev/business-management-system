import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const pdf = (name = 'receipt.pdf', bytes = 1024) => {
  const f = new FormData();
  f.append('file', new File([new Uint8Array(bytes).fill(37)], name, { type: 'application/pdf' }));
  return f;
};

describe('attachments', () => {
  let owner: Client;
  let expenseId: string;

  it('uploads, lists and downloads a receipt for an expense', async () => {
    owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    expenseId = (await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Rent', amount: '500000' })).body.data.id;
    const up = await owner.request('POST', `/attachments?entityType=expense&entityId=${expenseId}`, pdf('Invoice <Nov>.pdf'));
    expect(up.status).toBe(201);
    expect(up.body.data).toMatchObject({ fileName: 'Invoice _Nov_.pdf', contentType: 'application/pdf', sizeBytes: 1024 });
    expect(up.body.data.storageKey).toBeUndefined();
    const list = await owner.get(`/attachments?entityType=expense&entityId=${expenseId}`);
    expect(list.body.data).toHaveLength(1);
    const dl = await owner.request('GET', `/attachments/${up.body.data.id}/download`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('application/pdf');
    expect(dl.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(dl.headers.get('content-disposition')).toMatch(/^inline/);
  });

  it('rejects disallowed types and oversized files', async () => {
    const exe = new FormData();
    exe.append('file', new File(['MZ'], 'virus.exe', { type: 'application/x-msdownload' }));
    expect((await owner.request('POST', `/attachments?entityType=expense&entityId=${expenseId}`, exe)).status).toBe(422);
    expect((await owner.request('POST', `/attachments?entityType=expense&entityId=${expenseId}`, pdf('big.pdf', 10 * 1024 * 1024 + 1))).status).toBe(422);
  });

  it('keeps supporting documents once the expense is approved', async () => {
    const extra = (await owner.request('POST', `/attachments?entityType=expense&entityId=${expenseId}`, pdf('draft.pdf'))).body.data;
    expect((await owner.delete(`/attachments/${extra.id}`)).status).toBe(200);
    expect(ctx.storage.objects.size).toBe(1);
    await owner.post(`/finance/expenses/${expenseId}/decision`, { decision: 'approve' });
    const [kept] = (await owner.get(`/attachments?entityType=expense&entityId=${expenseId}`)).body.data;
    const del = await owner.delete(`/attachments/${kept.id}`);
    expect(del.status).toBe(422);
    expect(del.body.error.message).toMatch(/retained/);
  });

  it('enforces document permissions, entitlement and tenant isolation', async () => {
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.get(`/attachments?entityType=expense&entityId=${expenseId}`)).status).toBe(403);
    const other = await ctx.registerBusiness();
    await other.post('/subscription/trials', { planCode: 'business' });
    expect((await other.get(`/attachments?entityType=expense&entityId=${expenseId}`)).status).toBe(404);
    const [a] = (await owner.get(`/attachments?entityType=expense&entityId=${expenseId}`)).body.data;
    expect((await other.request('GET', `/attachments/${a.id}/download`)).status).toBe(404);
    const free = await ctx.registerBusiness();
    expect((await free.get(`/attachments?entityType=expense&entityId=${expenseId}`)).status).toBe(402);
  });
});
