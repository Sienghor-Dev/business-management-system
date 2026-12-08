import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@bms/shared';
import { createStaff, setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));
const account = (accounts: any[], code: string) => accounts.find((a) => a.code === code).id;

async function financeBusiness() {
  const owner = await ctx.registerBusiness();
  await owner.post('/subscription/trials', { planCode: 'business' });
  const accounts = (await owner.get('/finance/accounts')).body.data;
  const cashAccounts = (await owner.get('/finance/cash-accounts')).body.data;
  return { owner, accounts, cash: cashAccounts.find((a: any) => a.accountKind === 'cash'), bank: cashAccounts.find((a: any) => a.accountKind === 'bank') };
}

describe('Scenario E — expenses and cash control', () => {
  it('records, approves and pays an expense — accrual and settlement are separate entries', async () => {
    const { owner, cash } = await financeBusiness();
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const rent = cats.find((c: any) => c.name === 'Rent');
    const e = await owner.post('/finance/expenses', { categoryId: rent.id, expenseDate: today(), description: 'Shop rent November', payeeName: 'Landlord', amount: '800000' });
    expect(e.status).toBe(201);
    expect(e.body.data).toMatchObject({ status: 'pending_approval', balanceDue: '800000.0000' });
    expect((await owner.post(`/finance/expenses/${e.body.data.id}/payments`, { paymentDate: today(), cashAccountId: cash.id, amount: '800000' })).status).toBe(422);
    const approved = await owner.post(`/finance/expenses/${e.body.data.id}/decision`, { decision: 'approve' });
    expect(approved.body.data.status).toBe('approved');
    const paid = await owner.post(`/finance/expenses/${e.body.data.id}/payments`, { paymentDate: today(), cashAccountId: cash.id, amount: '800000' });
    expect(paid.body.data).toMatchObject({ paymentStatus: 'paid', balanceDue: '0.0000' });
    const accrual = (await owner.get(`/finance/journals?sourceType=expense`)).body.data[0];
    expect(byAccount((await owner.get(`/finance/journals/${accrual.id}`)).body.data)).toEqual({ '6200': 800000, '2100': -800000 });
    const settlement = (await owner.get(`/finance/journals?sourceType=bill_payment`)).body.data[0];
    expect(byAccount((await owner.get(`/finance/journals/${settlement.id}`)).body.data)).toEqual({ '2100': 800000, '1110': -800000 });
    const report = (await owner.get(`/finance/reports/expenses`)).body.data;
    expect(report[0]).toMatchObject({ code: '6200', amount: '800000.0000' });
    const cashBal = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.id === cash.id);
    expect(cashBal.balanceBase).toBe('-800000.0000');
  });

  it('VAT and withholding on a service expense', async () => {
    const { owner } = await financeBusiness();
    const tax = (await owner.get('/finance/tax')).body.data;
    const vat10 = tax.codes.find((c: any) => c.code === 'VAT10');
    const wht = tax.withholding.find((w: any) => w.code === 'WHT-SVC-RES');
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const e = (await owner.post('/finance/expenses', { categoryId: cats.find((c: any) => c.name === 'Professional fees').id, expenseDate: today(), description: 'Bookkeeping', amount: '1000000', taxCodeId: vat10.id, withholdingRuleId: wht.id })).body.data;
    expect(e).toMatchObject({ subtotal: '1000000.0000', taxAmount: '100000.0000', withholdingAmount: '150000.0000', total: '1100000.0000', balanceDue: '950000.0000' });
    await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'approve' });
    const j = (await owner.get(`/finance/journals?sourceType=expense`)).body.data[0];
    expect(byAccount((await owner.get(`/finance/journals/${j.id}`)).body.data)).toEqual({ '6290': 1000000, '1410': 100000, '2100': -950000, '2220': -150000 });
    const summary = (await owner.get('/finance/reports/tax-summary')).body.data;
    expect(summary.inputVat).toBe('100000.0000');
  });

  it('rejects, voids and restricts expense actions by permission', async () => {
    const { owner } = await financeBusiness();
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const e = (await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Unclear', amount: '1000' })).body.data;
    expect((await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'reject' })).status).toBe(422);
    expect((await owner.post(`/finance/expenses/${e.id}/decision`, { decision: 'reject', reason: 'No receipt' })).body.data.status).toBe('rejected');
    const e2 = (await owner.post('/finance/expenses', { categoryId: cats[0].id, expenseDate: today(), description: 'Dup', amount: '5000' })).body.data;
    await owner.post(`/finance/expenses/${e2.id}/decision`, { decision: 'approve' });
    expect((await owner.post(`/finance/expenses/${e2.id}/void`, { reason: 'Duplicate' })).body.data.status).toBe('void');
    expect((await owner.get('/finance/trial-balance')).body.data.rows.find((r: any) => r.code === '2100').closingCredit).toBe('0.0000');
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.get('/finance/expenses')).status).toBe(403);
  });

  it('cash register: float + cash sales − pay-outs = expected; shortage needs another user to approve', async () => {
    const { owner } = await financeBusiness();
    await owner.patch('/finance/settings', { cashVarianceApprovalThreshold: '1000' });
    const { client: cashier } = await createStaff(ctx, owner, ['cashier']);
    const p = (await owner.post('/products', { name: 'Tea', sku: 'TEA', sellingPrice: '3000', initialStock: '50' })).body.data;
    const session = await cashier.post('/finance/cash-sessions', { openingFloat: '50000' });
    expect(session.status).toBe(201);
    expect((await cashier.post('/finance/cash-sessions', { openingFloat: '1' })).status).toBe(409);
    for (let i = 0; i < 3; i++) await cashier.post('/sales', { lines: [{ productId: p.id, quantity: '2' }], payments: [{ method: 'cash', amount: '6000' }] });
    await cashier.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'card', amount: '3000' }] }); // not cash
    await cashier.post(`/finance/cash-sessions/${session.body.data.id}/movements`, { movementType: 'pay_out', amount: '4000', reason: 'Ice delivery' });
    const live = (await cashier.get('/finance/cash-sessions/current')).body.data.live;
    expect(live).toMatchObject({ cashSales: '18000.0000', payOuts: '4000.0000', expectedCash: '64000.0000' });
    const closed = await cashier.post(`/finance/cash-sessions/${session.body.data.id}/close`, { countedCash: '61500', note: 'Short' });
    expect(closed.body.data).toMatchObject({ status: 'closed', expectedCash: '64000.0000', variance: '-2500.0000', requiresApproval: true });
    expect((await cashier.post(`/finance/cash-sessions/${session.body.data.id}/approve`, {})).status).toBe(403);
    const approved = await owner.post(`/finance/cash-sessions/${session.body.data.id}/approve`, { note: 'Discussed with cashier' });
    expect(approved.body.data.status).toBe('approved');
    const v = (await owner.get('/finance/journals?sourceType=cash_session')).body.data[0];
    expect(byAccount((await owner.get(`/finance/journals/${v.id}`)).body.data)).toEqual({ '1110': -2500, '6900': 2500 });
    // Cash sales went to the register's cash account.
    const sales = (await owner.get('/finance/journals?sourceType=sale')).body.data;
    const first = (await owner.get(`/finance/journals/${sales[sales.length - 1].id}`)).body.data;
    expect(byAccount(first)['1110']).toBe(6000);
  });

  it('cash and bank transfers, and a bank reconciliation that must tie to the statement', async () => {
    const { owner, accounts, cash, bank } = await financeBusiness();
    await owner.post('/finance/cash-transactions', { transactionType: 'receipt', cashAccountId: cash.id, counterAccountId: account(accounts, '3100'), transactionDate: today(), amount: '2000000', description: 'Owner capital' });
    const t = await owner.post('/finance/cash-transactions', { transactionType: 'transfer', cashAccountId: cash.id, counterCashAccountId: bank.id, transactionDate: today(), amount: '1500000', description: 'Bank deposit' });
    expect(t.status).toBe(201);
    await owner.post('/finance/cash-transactions', { transactionType: 'payment', cashAccountId: bank.id, counterAccountId: account(accounts, '6280'), transactionDate: today(), amount: '5000', description: 'Bank fee' });
    const balances = (await owner.get('/finance/cash-accounts')).body.data;
    expect(balances.find((a: any) => a.id === cash.id).balanceBase).toBe('500000.0000');
    expect(balances.find((a: any) => a.id === bank.id).balanceBase).toBe('1495000.0000');
    const rec = (await owner.post('/finance/reconciliations', { cashAccountId: bank.id, statementDate: today(), statementBalance: '1495000' })).body.data;
    let state = (await owner.get(`/finance/reconciliations/${rec.id}`)).body.data;
    expect(state.lines).toHaveLength(2);
    expect((await owner.post(`/finance/reconciliations/${rec.id}/complete`)).status).toBe(422);
    state = (await owner.put(`/finance/reconciliations/${rec.id}/lines`, { journalLineIds: state.lines.map((l: any) => l.id), cleared: true })).body.data;
    expect(state.difference).toBe('0.0000');
    expect((await owner.post(`/finance/reconciliations/${rec.id}/complete`)).body.data.status).toBe('completed');
  });
});

describe('Scenario G — opening balances, statements and period closing', () => {
  it('validates, posts opening balances, closes periods and only allows audited reopening', async () => {
    const { owner, accounts } = await financeBusiness();
    const p = (await owner.post('/products', { name: 'Rice', sku: 'RICE', sellingPrice: '30000', initialStock: '20' })).body.data; // Free-era stock, zero cost
    const asOf = addDays(`${today().slice(0, 7)}-01`, -1); // last day of previous month
    const supplier = (await owner.post('/finance/suppliers', { name: 'Old Supplier' })).body.data;
    const draft = await owner.put('/finance/opening-balances', {
      asOfDate: asOf,
      lines: [
        { accountId: account(accounts, '1110'), debit: '1000000' },
        { accountId: account(accounts, '1120'), debit: '4000000' },
        { accountId: account(accounts, '2100'), credit: '700000', partyType: 'supplier', partyId: supplier.id },
        { accountId: account(accounts, '3100'), credit: '4000000' },
      ],
      inventory: [{ productId: p.id, unitCost: '20000' }],
    });
    expect(draft.status).toBe(200);
    const v = draft.body.data.validation;
    expect(v).toMatchObject({ totalDebit: '5400000.0000', totalCredit: '4700000.0000', inventoryValue: '400000.0000', difference: '700000.0000' });
    expect(v.issues.find((i: any) => i.code === 'unbalanced').message).toMatch(/exceed credits .* by 700000/);
    const refused = await owner.post('/finance/opening-balances/post', {});
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toMatch(/out of balance by 700000/);
    // Fix: the missing 700,000 is retained earnings from prior years.
    await owner.put('/finance/opening-balances', {
      asOfDate: asOf,
      lines: [
        { accountId: account(accounts, '1110'), debit: '1000000' },
        { accountId: account(accounts, '1120'), debit: '4000000' },
        { accountId: account(accounts, '2100'), credit: '700000', partyType: 'supplier', partyId: supplier.id },
        { accountId: account(accounts, '3100'), credit: '4000000' },
        { accountId: account(accounts, '3200'), credit: '700000' },
      ],
      inventory: [{ productId: p.id, unitCost: '20000' }],
    });
    const posted = await owner.post('/finance/opening-balances/post', {});
    expect(posted.status).toBe(200);
    expect(posted.body.data.batch.status).toBe('posted');
    expect(posted.body.data.validation.accountingEquation.balanced).toBe(true);
    expect((await owner.get(`/products/${p.id}`)).body.data.balances[0].totalValue).toBe('400000.0000');

    const bs = (await owner.get(`/finance/reports/balance-sheet?asOf=${asOf}`)).body.data;
    expect(bs).toMatchObject({ balanced: true, assets: { total: '5400000.0000' }, liabilities: { total: '700000.0000' } });
    expect(bs.equity.total).toBe('4700000.0000');

    // Trade this month, then check the P&L.
    await owner.post('/sales', { lines: [{ productId: p.id, quantity: '2' }], payments: [{ method: 'cash', amount: '60000' }] });
    const pl = (await owner.get('/finance/reports/profit-and-loss')).body.data;
    expect(pl).toMatchObject({ revenue: { total: '60000.0000' }, cogs: { total: '40000.0000' }, grossProfit: '20000.0000', netProfit: '20000.0000' });
    const cf = (await owner.get('/finance/reports/cash-flow')).body.data;
    expect(cf).toMatchObject({ openingCash: '5000000.0000', operating: { total: '60000.0000' }, closingCash: '5060000.0000' });

    // Close the previous month (contains the opening entry).
    const periods = (await owner.get('/finance/periods')).body.data;
    const prev = periods.find((x: any) => x.endDate === asOf);
    const current = periods.find((x: any) => x.startDate === `${today().slice(0, 7)}-01`);
    expect((await owner.post(`/finance/periods/${current.id}/close`, { acknowledgeWarnings: true })).status).toBe(422); // previous still open
    const checklist = (await owner.get(`/finance/periods/${prev.id}/checklist`)).body.data;
    expect(checklist.items.find((i: any) => i.key === 'trial_balance').status).toBe('ok');
    const needsAck = await owner.post(`/finance/periods/${prev.id}/close`, { acknowledgeWarnings: false });
    if (needsAck.status === 422) expect(needsAck.body.error.details.requiresAcknowledgement).toBe(true);
    expect((await owner.post(`/finance/periods/${prev.id}/close`, { acknowledgeWarnings: true })).status).toBe(200);

    // Backdated changes into the closed period are rejected.
    const backdated = await owner.post('/finance/journals', { entryDate: asOf, description: 'Backdated', lines: [{ accountId: account(accounts, '1110'), debit: '1' }, { accountId: account(accounts, '3100'), credit: '1' }] });
    expect(backdated.status).toBe(422);
    expect(backdated.body.error.code).toBe('PERIOD_CLOSED');

    // Only users with periods.reopen can reopen, with a reason, and it is audited.
    const { client: accountant } = await createStaff(ctx, owner, ['accountant']);
    expect((await accountant.post(`/finance/periods/${prev.id}/reopen`, { reason: 'Missed invoice' })).status).toBe(403);
    expect((await owner.post(`/finance/periods/${prev.id}/reopen`, { reason: '' })).status).toBe(422);
    const reopened = await owner.post(`/finance/periods/${prev.id}/reopen`, { reason: 'Supplier invoice dated last month arrived late' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data.find((x: any) => x.id === prev.id).events.map((e: any) => e.action)).toEqual(['reopen', 'close']);
    const audit = (await owner.get('/audit-logs?entityType=accounting_period')).body.data.map((a: any) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['period.closed', 'period.reopened']));
    expect((await owner.post('/finance/journals', { entryDate: asOf, description: 'Late invoice fix', lines: [{ accountId: account(accounts, '6800'), debit: '10' }, { accountId: account(accounts, '1110'), credit: '10' }] })).status).toBe(201);
  });
});

describe('recurring expenses', () => {
  it('generates due expenses once per date and awaits approval', async () => {
    const { owner } = await financeBusiness();
    const cats = (await owner.get('/finance/expense-categories')).body.data;
    const start = addDays(today(), -40);
    const r = await owner.post('/finance/recurring-expenses', { name: 'Internet', categoryId: cats.find((c: any) => c.name === 'Internet').id, amount: '120000', frequency: 'monthly', startDate: start, dueDays: 7 });
    expect(r.status).toBe(201);
    const g1 = await owner.post('/finance/recurring-expenses/generate');
    expect(g1.body.data.created).toBe(2); // start and start + 1 month are both due
    expect((await owner.post('/finance/recurring-expenses/generate')).body.data.created).toBe(0);
    const list = (await owner.get('/finance/expenses?status=pending_approval')).body.data;
    expect(list).toHaveLength(2);
    expect(list.every((e: any) => e.description === 'Internet')).toBe(true);
  });
});
