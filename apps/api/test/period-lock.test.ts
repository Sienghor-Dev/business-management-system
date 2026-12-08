/**
 * Regression tests for audit finding F-03 (promoted from apps/api/audit/periods.audit.test.ts):
 * closed periods cannot be bypassed by posting before the earliest period row, and the
 * database trigger enforces the same rule without the application.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { addDays } from '@bms/shared';
import { findPgError } from '../src/shared/errors';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const account = (accounts: any[], code: string) => accounts.find((a) => a.code === code).id;
const journal = (accounts: any[], entryDate: string, amount = '1000') => ({
  entryDate, description: 'probe',
  lines: [{ accountId: account(accounts, '6800'), debit: amount }, { accountId: account(accounts, '1110'), credit: amount }],
});

/** Books start at the end of last month (opening balance), that month closed. */
async function closedBooks() {
  const owner = await ctx.registerBusiness();
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  const accounts = (await owner.get('/finance/accounts')).body.data;
  const asOf = addDays(`${today().slice(0, 7)}-01`, -1);
  expect((await owner.put('/finance/opening-balances', { asOfDate: asOf, lines: [{ accountId: account(accounts, '1110'), debit: '1000000' }, { accountId: account(accounts, '3100'), credit: '1000000' }], inventory: [] })).status).toBe(200);
  expect((await owner.post('/finance/opening-balances/post', {})).status).toBe(200);
  const prev = (await owner.get('/finance/periods')).body.data.find((x: any) => x.endDate === asOf);
  expect((await owner.post(`/finance/periods/${prev.id}/close`, { acknowledgeWarnings: true })).status).toBe(200);
  return { owner, accounts, asOf, periodId: prev.id as string };
}

describe('F-03 period lock', () => {
  it('rejects entries dated before the earliest period row once a later period is closed', async () => {
    const { owner, accounts, asOf } = await closedBooks();
    expect((await owner.post('/finance/journals', journal(accounts, asOf))).status).toBe(422);
    const twoYearsBack = `${Number(asOf.slice(0, 4)) - 2}-06-15`;
    const res = await owner.post('/finance/journals', journal(accounts, twoYearsBack, '500000'));
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('PERIOD_CLOSED');
    // No period row was created for the rejected date.
    expect((await owner.get('/finance/periods')).body.data.some((p: any) => p.startDate === `${twoYearsBack.slice(0, 7)}-01`)).toBe(false);
    // The current month stays open.
    expect((await owner.post('/finance/journals', journal(accounts, today()))).status).toBe(201);
  });

  it('applies to every dated document, not only manual journals (customer payment)', async () => {
    const { owner, asOf } = await closedBooks();
    const p = (await owner.post('/products', { name: 'TV', sku: 'TV', sellingPrice: '100000', initialStock: '2' })).body.data;
    const customer = (await owner.post('/finance/customers', { name: 'Dara' })).body.data;
    const sale = (await owner.post('/sales', { customerId: customer.id, lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'credit', amount: '100000' }] })).body.data;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const backdated = await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: `${Number(asOf.slice(0, 4)) - 1}-01-10`, cashAccountId: cash.id, amount: '1000' });
    expect(backdated.status).toBe(422);
    expect((await owner.get(`/sales/${sale.id}`)).body.data.balanceDue).toBe('100000.0000');
  });

  it('rejects entries before the books start date once opening balances are posted, even with no closed period', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const asOf = addDays(`${today().slice(0, 7)}-01`, -1);
    // Before opening balances are posted the start is provisional: back-dated entries are allowed.
    expect((await owner.post('/finance/journals', journal(accounts, addDays(asOf, -40)))).status).toBe(201);
    await owner.put('/finance/opening-balances', { asOfDate: asOf, lines: [{ accountId: account(accounts, '1110'), debit: '5000' }, { accountId: account(accounts, '3100'), credit: '5000' }], inventory: [] });
    expect((await owner.post('/finance/opening-balances/post', {})).status).toBe(200);
    const before = await owner.post('/finance/journals', journal(accounts, addDays(asOf, -1)));
    expect(before.status).toBe(422);
    expect(before.body.error.code).toBe('BEFORE_BOOKS_START');
    expect((await owner.post('/finance/journals', journal(accounts, asOf))).status).toBe(201); // books start day itself is open
  });

  it('reopening the closed period makes it postable again; earlier dates still need the books start rule', async () => {
    const { owner, accounts, asOf, periodId } = await closedBooks();
    expect((await owner.post(`/finance/periods/${periodId}/reopen`, { reason: 'Late invoice' })).status).toBe(200);
    expect((await owner.post('/finance/journals', journal(accounts, asOf))).status).toBe(201);
    expect((await owner.post('/finance/journals', journal(accounts, addDays(asOf, -1)))).body.error.code).toBe('BEFORE_BOOKS_START');
  });
});

describe('F-03 database trigger (bypassing the application)', () => {
  async function directPost(owner: Client, entryDate: string) {
    const orgId = owner.orgId!;
    const me = (await owner.get('/me')).body.data.user;
    const accs = await ctx.db.select().from(tables.accounts).where(and(eq(tables.accounts.organizationId, orgId), eq(tables.accounts.isPostable, true)));
    const [a, b] = [accs.find((x) => x.code === '6800')!, accs.find((x) => x.code === '1110')!];
    try {
      await ctx.db.transaction(async (tx) => {
        const [e] = await tx
          .insert(tables.journalEntries)
          .values({ organizationId: orgId, entryNo: `DIRECT-${crypto.randomUUID().slice(0, 8)}`, entryDate, entryType: 'manual', description: 'direct', currency: 'KHR', totalDebit: '10', totalCredit: '10', status: 'draft', createdBy: me.id })
          .returning({ id: tables.journalEntries.id });
        await tx.insert(tables.journalLines).values([
          { entryId: e!.id, organizationId: orgId, lineNo: 1, entryDate, accountId: a.id, debit: '10', credit: '0', currency: 'KHR', exchangeRate: '1' },
          { entryId: e!.id, organizationId: orgId, lineNo: 2, entryDate, accountId: b.id, debit: '0', credit: '10', currency: 'KHR', exchangeRate: '1' },
        ]);
        await tx.update(tables.journalEntries).set({ status: 'posted', postedAt: new Date(), postedBy: me.id }).where(eq(tables.journalEntries.id, e!.id));
      });
      return null;
    } catch (err) {
      return findPgError(err)?.message ?? String(err);
    }
  }

  it('refuses a posted entry dated before a closed period even without a period row', async () => {
    const { owner, asOf } = await closedBooks();
    expect(await directPost(owner, `${Number(asOf.slice(0, 4)) - 2}-06-15`)).toMatch(/closed/);
  });

  it('refuses a posted entry dated before the books start', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const asOf = addDays(today(), -3);
    await owner.put('/finance/opening-balances', { asOfDate: asOf, lines: [{ accountId: account(accounts, '1110'), debit: '5000' }, { accountId: account(accounts, '3100'), credit: '5000' }], inventory: [] });
    expect((await owner.post('/finance/opening-balances/post', {})).status).toBe(200);
    expect(await directPost(owner, addDays(asOf, -1))).toMatch(/before the books start/);
    expect(await directPost(owner, today())).toBeNull();
  });
});
