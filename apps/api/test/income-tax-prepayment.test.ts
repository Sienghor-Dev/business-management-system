/**
 * Phase 8 — F-13: monthly prepayment of tax on income (PToI) and annual settlement.
 * Every expected rate below comes from the seeded configuration rows, not from application code.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const thisMonth = () => today().slice(0, 7);

async function financeBusiness() {
  const owner = await ctx.registerBusiness();
  expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
  expect((await owner.get('/finance/tax')).status).toBe(200);
  return owner;
}
const enable = (owner: Client, from: string, over: Record<string, unknown> = {}) =>
  owner.put('/finance/tax/income-tax/profile', { incomeTaxRegime: 'self_assessment', prepaymentEnabled: true, prepaymentEnabledFrom: from, qualifiedInvestmentProject: false, subjectToMinimumTax: false, ...over });

async function accountId(owner: Client, code: string) {
  return ((await owner.get('/finance/accounts')).body.data as any[]).find((a) => a.code === code).id as string;
}
/** Book service revenue with a manual journal (dated; counted in the turnover base as other revenue). */
async function revenue(owner: Client, date: string, amount: string) {
  const res = await owner.post('/finance/journals', { entryDate: date, description: `Service revenue ${date}`, lines: [{ accountId: await accountId(owner, '1110'), debit: amount }, { accountId: await accountId(owner, '4200'), credit: amount }] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}
async function balance(owner: Client, code: string) {
  const r = await ctx.db.execute(sql`SELECT coalesce(sum(l.debit - l.credit), 0)::numeric::text AS b FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.organization_id = ${owner.orgId} AND a.code = ${code}`);
  return Number(((r as any).rows ?? r)[0].b);
}
const calc = (owner: Client, month: string) => owner.post('/finance/tax/income-tax/prepayments', { month });
async function recordAndPay(owner: Client, month: string, paymentDate?: string) {
  const c = await calc(owner, month);
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  const rec = await owner.post(`/finance/tax/income-tax/prepayments/${c.body.data.id}/record`, {});
  expect(rec.status, JSON.stringify(rec.body)).toBe(200);
  if (rec.body.data.status === 'recorded') {
    const cash = ((await owner.get('/finance/cash-accounts')).body.data as any[]).find((a) => a.accountKind === 'cash');
    const pay = await owner.post(`/finance/tax/income-tax/prepayments/${c.body.data.id}/payment`, { cashAccountId: cash.id, paymentDate: paymentDate ?? rec.body.data.dueDate, reference: `PToI ${month}` });
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    return pay.body.data;
  }
  return rec.body.data;
}

describe('enablement and applicability', () => {
  it('is not enabled automatically for a registered business', async () => {
    const owner = await financeBusiness();
    const o = (await owner.get('/finance/tax/income-tax')).body.data;
    expect(o.profile.prepaymentEnabled).toBe(false);
    expect(o.rules.map((r: any) => [r.kind, r.rate, r.verificationStatus]).sort()).toEqual([['minimum_tax', '1.000000', 'pending_adviser_verification'], ['prepayment', '1.000000', 'pending_adviser_verification']]);
    expect(o.disclaimer).toMatch(/not a claim of tax compliance/);
    const res = await calc(owner, thisMonth());
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/not enabled/);
  });

  it('respects the start month, taxpayer class and regime', async () => {
    const owner = await financeBusiness();
    expect((await enable(owner, '2026-06-01')).status).toBe(200);
    expect((await calc(owner, '2026-05')).body.error.message).toMatch(/applies from 2026-06-01/);
    expect((await enable(owner, '2026-01-01', { incomeTaxRegime: 'exempt_entity' })).status).toBe(200);
    expect((await calc(owner, '2026-06')).body.error.message).toMatch(/exempt entity/);
    await enable(owner, '2026-01-01');
    await owner.put('/finance/tax/profile', { taxpayerClass: 'unregistered', vatRegistered: false, pricesIncludeTax: false });
    expect((await calc(owner, '2026-06')).body.error.message).toMatch(/unregistered/);
    expect((await enable(owner, '2026-01-01', { prepaymentEnabled: true, prepaymentEnabledFrom: undefined })).status).toBe(422);
  });

  it('is tenant-scoped and needs tax.manage to calculate', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2026-01-01');
    const intruder = await ctx.registerBusiness();
    intruder.orgId = owner.orgId;
    expect((await calc(intruder, thisMonth())).status).toBe(403);
  });
});

describe('monthly prepayment', () => {
  it('normal taxable business: 1% of the month\'s turnover, due the 20th of the next month; recorded as a prepaid credit, then paid', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01');
    await revenue(owner, '2025-11-10', '10000000');
    await revenue(owner, '2025-12-02', '999999'); // other month — not in November's base
    const c = await calc(owner, '2025-11');
    expect(c.body.data).toMatchObject({ periodMonth: '2025-11-01', rate: '1.000000', otherRevenue: '10000000.0000', turnoverBase: '10000000.0000', amount: '100000.0000', dueDate: '2025-12-20', status: 'calculated', exemptDays: 0 });
    expect(await balance(owner, '1440')).toBe(0); // calculating posts nothing

    const paid = await recordAndPay(owner, '2025-11');
    expect(paid.status).toBe('paid');
    expect(await balance(owner, '1440')).toBe(100000); // prepaid tax credit (asset), not an expense
    expect(await balance(owner, '2251')).toBe(0); // payable raised then settled
    expect(await balance(owner, '7900')).toBe(0);
    const entries = await ctx.db.select().from(tables.journalEntries).where(and(eq(tables.journalEntries.organizationId, owner.orgId!), eq(tables.journalEntries.sourceType, 'income_tax_prepayment')));
    expect(entries.map((e) => [e.entryDate, e.sourceEvent]).sort()).toEqual([['2025-11-30', 'recorded'], ['2025-12-20', 'paid']]);
    // A recorded month cannot be recalculated.
    expect((await calc(owner, '2025-11')).status).toBe(409);
  });

  it('VAT-inclusive prices: VAT is excluded from the base; discounts and refunds reduce it', async () => {
    const owner = await financeBusiness();
    const codes = (await owner.get('/finance/tax')).body.data.codes;
    const vat10 = codes.find((x: any) => x.code === 'VAT10').id;
    expect((await owner.put('/finance/tax/profile', { taxpayerClass: 'medium', vatRegistered: true, vatNumber: 'K001-900000003', pricesIncludeTax: true, defaultSalesTaxCodeId: vat10 })).status).toBe(200);
    await enable(owner, `${thisMonth()}-01`);
    const p = (await owner.post('/products', { name: 'Tea', sku: 'TEA', sellingPrice: '110000', initialStock: '20', taxCodeId: vat10 })).body.data;
    const sale = await owner.post('/sales', { lines: [{ productId: p.id, quantity: '3', discountAmount: '33000' }], payments: [{ method: 'cash', amount: '297000' }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    // 3 × 110,000 − 33,000 = 297,000 incl. VAT → 270,000 net + 27,000 VAT.
    const line = sale.body.data.lines[0];
    expect((await owner.post(`/sales/${sale.body.data.id}/refunds`, { reason: 'one back', restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] })).status).toBe(201);
    const c = (await calc(owner, thisMonth())).body.data;
    expect(c.salesNet).toBe('180000.0000'); // 270,000 − one third refunded (90,000)
    expect(c.otherTaxes).toBe('0.0000'); // VAT is never part of the base
    expect(c.amount).toBe('1800.0000');
  });

  it('includes taxes other than VAT (e.g. a specific tax) in the base', async () => {
    const owner = await financeBusiness();
    await enable(owner, `${thisMonth()}-01`);
    const st = await owner.post('/finance/tax/codes', { code: 'SPT10', name: 'Specific tax 10%', treatment: 'standard', appliesTo: 'sales', inputRecoverable: false, active: true, rate: '10', effectiveFrom: '2020-01-01' });
    expect(st.status, JSON.stringify(st.body)).toBe(201);
    await ctx.db.update(tables.taxCodes).set({ taxType: 'specific' }).where(eq(tables.taxCodes.id, st.body.data.id));
    await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000004', pricesIncludeTax: false });
    const p = (await owner.post('/products', { name: 'Beer', sku: 'BEER', sellingPrice: '50000', initialStock: '10', taxCodeId: st.body.data.id })).body.data;
    expect((await owner.post('/sales', { lines: [{ productId: p.id, quantity: '2' }], payments: [{ method: 'cash', amount: '110000' }] })).status).toBe(201);
    const c = (await calc(owner, thisMonth())).body.data;
    expect([c.salesNet, c.otherTaxes, c.turnoverBase, c.amount]).toEqual(['100000.0000', '10000.0000', '110000.0000', '1100.0000']);
  });

  it('uses the rule version in force for the month: a configured 2% version changes the result without code changes', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01');
    await revenue(owner, '2025-03-15', '1000000');
    await revenue(owner, '2025-04-15', '1000000');
    const add = await owner.post('/finance/tax/income-tax/rules', { kind: 'prepayment', name: 'Test 2% version', rate: '2', paymentDueDay: 15, effectiveFrom: '2025-04-01', legalReference: 'Hypothetical amendment (test)' });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    expect((await owner.post('/finance/tax/income-tax/rules', { kind: 'prepayment', name: 'Back-dated', rate: '3', paymentDueDay: 15, effectiveFrom: '2025-04-01', legalReference: 'x' })).status).toBe(422);
    expect((await calc(owner, '2025-03')).body.data).toMatchObject({ rate: '1.000000', amount: '10000.0000', dueDate: '2025-04-20' });
    expect((await calc(owner, '2025-04')).body.data).toMatchObject({ rate: '2.000000', amount: '20000.0000', dueDate: '2025-05-15' });
    const rules = (await owner.get('/finance/tax/income-tax')).body.data.rules.filter((r: any) => r.kind === 'prepayment');
    expect(rules.map((r: any) => [r.effectiveFrom, r.effectiveTo, r.rate])).toEqual([['2000-01-01', '2025-03-31', '1.000000'], ['2025-04-01', null, '2.000000']]);
  });
});

describe('QIP and tax holidays', () => {
  it('a tax-exempt QIP month owes nothing and cannot be recorded', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01', { qualifiedInvestmentProject: true, qipReference: 'CDC final registration 123' });
    expect((await owner.post('/finance/tax/income-tax/exemptions', { kind: 'qip_tax_holiday', description: 'QIP tax holiday', reference: 'CDC 123', effectiveFrom: '2024-01-01', effectiveTo: '2026-12-31', exemptsPrepayment: true, exemptsMinimumTax: true })).status).toBe(201);
    await revenue(owner, '2025-05-10', '50000000');
    const c = (await calc(owner, '2025-05')).body.data;
    expect(c).toMatchObject({ status: 'exempt', amount: '0.0000', turnoverBase: '0.0000', exemptDays: 31 });
    const rec = await owner.post(`/finance/tax/income-tax/prepayments/${c.id}/record`, {});
    expect(rec.status).toBe(422);
    expect(await balance(owner, '1440')).toBe(0);
  });

  it('holiday ending mid-month: only turnover after the end date is taxed; the first month after is fully taxed', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01', { qualifiedInvestmentProject: true });
    await owner.post('/finance/tax/income-tax/exemptions', { kind: 'qip_tax_holiday', description: 'QIP tax holiday', effectiveFrom: '2022-03-16', effectiveTo: '2025-03-15', exemptsPrepayment: true, exemptsMinimumTax: true });
    await revenue(owner, '2025-03-15', '7000000'); // last holiday day — exempt
    await revenue(owner, '2025-03-16', '3000000'); // first taxable day
    await revenue(owner, '2025-04-01', '2000000');
    expect((await calc(owner, '2025-03')).body.data).toMatchObject({ turnoverBase: '3000000.0000', amount: '30000.0000', exemptDays: 15, status: 'calculated' });
    expect((await calc(owner, '2025-04')).body.data).toMatchObject({ turnoverBase: '2000000.0000', exemptDays: 0 });
  });

  it('holiday starting mid-month: turnover before the start is taxed', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01');
    await owner.post('/finance/tax/income-tax/exemptions', { kind: 'statutory_exemption', description: 'Statutory exemption', effectiveFrom: '2025-06-10', exemptsPrepayment: true, exemptsMinimumTax: false });
    await revenue(owner, '2025-06-09', '1000000');
    await revenue(owner, '2025-06-10', '9000000');
    expect((await calc(owner, '2025-06')).body.data).toMatchObject({ turnoverBase: '1000000.0000', exemptDays: 21 });
  });

  it('an exemption cannot reach back over a month already recorded', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01');
    await revenue(owner, '2025-02-10', '1000000');
    await recordAndPay(owner, '2025-02');
    const res = await owner.post('/finance/tax/income-tax/exemptions', { kind: 'qip_tax_holiday', description: 'late', effectiveFrom: '2025-01-01', exemptsPrepayment: true, exemptsMinimumTax: true });
    expect(res.status).toBe(422);
  });
});

describe('annual settlement and credits', () => {
  it('reconciles: credits paid prepayments against tax on income; unused credit is carried forward and used the next year; the prepaid account always reconciles', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2024-01-01');
    await revenue(owner, '2024-01-15', '10000000');
    await revenue(owner, '2024-02-15', '5000000');
    await recordAndPay(owner, '2024-01');
    await recordAndPay(owner, '2024-02');

    // Unrecorded months block the settlement.
    await revenue(owner, '2024-03-15', '1000000');
    await calc(owner, '2024-03');
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2024, taxOnIncome: '100000' })).body.error.message).toMatch(/2024-03/);
    await recordAndPay(owner, '2024-03');

    const s1 = await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2024, taxOnIncome: '100000' });
    expect(s1.status, JSON.stringify(s1.body)).toBe(201);
    // Paid: 100,000 + 50,000 + 10,000 = 160,000. Applied 100,000; 60,000 carried forward.
    expect(s1.body.data).toMatchObject({ prepaymentsPaid: '160000.0000', taxDue: '100000.0000', creditApplied: '100000.0000', balancePayable: '0.0000', creditCarriedForward: '60000.0000', creditLots: [{ originYear: 2024, amount: '60000.0000' }], minimumTax: '0.0000' });
    expect(await balance(owner, '7900')).toBe(100000);
    expect(await balance(owner, '1440')).toBe(60000);
    expect(await balance(owner, '2250')).toBe(0);
    let credit = (await owner.get('/finance/tax/income-tax')).body.data.credit;
    expect(credit).toMatchObject({ carriedForward: '60000.0000', expectedPrepaidBalance: '60000.0000', ledgerPrepaidBalance: '60000.0000', reconciled: true });
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2024, taxOnIncome: '1' })).status).toBe(409);

    // 2025: 20,000 paid + 60,000 brought forward against 150,000 tax → 70,000 payable.
    await revenue(owner, '2025-01-10', '2000000');
    await recordAndPay(owner, '2025-01');
    const s2 = (await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2025, taxOnIncome: '150000' })).body.data;
    expect(s2).toMatchObject({ creditBroughtForward: '60000.0000', prepaymentsPaid: '20000.0000', creditApplied: '80000.0000', balancePayable: '70000.0000', creditCarriedForward: '0.0000', creditLots: [] });
    expect(await balance(owner, '2250')).toBe(-70000); // tax on profit payable (credit balance)
    expect(await balance(owner, '1440')).toBe(0);
    credit = (await owner.get('/finance/tax/income-tax')).body.data.credit;
    expect(credit.reconciled).toBe(true);
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2023, taxOnIncome: '0' })).status).toBe(422); // later year already settled
  });

  it('a year cannot be skipped while it has uncredited paid prepayments', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2023-01-01');
    await revenue(owner, '2023-05-10', '1000000');
    await recordAndPay(owner, '2023-05');
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2024, taxOnIncome: '0' })).body.error.message).toMatch(/Settle 2023 first/);
  });

  it('expired credits are written off to tax expense when a carry-forward limit is configured', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2022-01-01');
    await revenue(owner, '2022-02-10', '5000000');
    await recordAndPay(owner, '2022-02');
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2022, taxOnIncome: '0' })).body.data.creditCarriedForward).toBe('50000.0000');
    await owner.post('/finance/tax/income-tax/rules', { kind: 'prepayment', name: 'With 1-year carry-forward (test)', rate: '1', paymentDueDay: 20, creditCarryForwardYears: 1, effectiveFrom: '2023-01-01', legalReference: 'test' });
    expect((await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2023, taxOnIncome: '0' })).body.data).toMatchObject({ creditExpired: '0.0000', creditCarriedForward: '50000.0000' });
    const s = (await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2024, taxOnIncome: '0' })).body.data;
    expect(s).toMatchObject({ creditExpired: '50000.0000', creditCarriedForward: '0.0000' });
    expect(await balance(owner, '1440')).toBe(0);
    expect(await balance(owner, '7900')).toBe(50000);
    expect((await owner.get('/finance/tax/income-tax')).body.data.credit.reconciled).toBe(true);
  });

  it('annual minimum tax interaction: when subject to it and it exceeds tax on income, minimum tax is due and prepayments are credited against it', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01', { subjectToMinimumTax: true });
    await revenue(owner, '2025-01-10', '60000000');
    await revenue(owner, '2025-07-10', '60000000');
    await recordAndPay(owner, '2025-01');
    await recordAndPay(owner, '2025-07');
    const s = (await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2025, taxOnIncome: '500000' })).body.data;
    // Turnover 120,000,000 × 1% (configured minimum-tax rule) = 1,200,000 > 500,000 tax on income.
    expect(s).toMatchObject({ turnover: '120000000.0000', minimumTaxRate: '1.000000', minimumTax: '1200000.0000', taxDue: '1200000.0000', minimumTaxBinds: true, prepaymentsPaid: '1200000.0000', creditApplied: '1200000.0000', balancePayable: '0.0000' });
  });

  it('a business not subject to minimum tax, or exempt for the year, pays only the tax on income', async () => {
    const owner = await financeBusiness();
    await enable(owner, '2025-01-01', { subjectToMinimumTax: true });
    await owner.post('/finance/tax/income-tax/exemptions', { kind: 'qip_tax_holiday', description: 'QIP', effectiveFrom: '2025-01-01', effectiveTo: '2025-12-31', exemptsPrepayment: true, exemptsMinimumTax: true });
    await revenue(owner, '2025-03-10', '90000000');
    const s = (await owner.post('/finance/tax/income-tax/settlements', { taxYear: 2025, taxOnIncome: '0' })).body.data;
    expect(s).toMatchObject({ minimumTax: '0.0000', taxDue: '0.0000', balancePayable: '0.0000' });
  });
});
