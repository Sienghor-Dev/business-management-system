import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const monthStart = () => `${today().slice(0, 7)}-01`;
const byAccount = (entry: any) => Object.fromEntries(entry.lines.map((l: any) => [l.accountCode, Number(l.debit) - Number(l.credit)]));

describe('Scenario F — payroll', () => {
  let owner: Client;
  let dara: any;
  let runId: string;
  let bank: any;

  it('creates employee payroll profiles with salary, allowance and an advance', async () => {
    owner = await ctx.registerBusiness({ businessName: 'Payroll Co' });
    await owner.post('/subscription/trials', { planCode: 'business' });
    const components = (await owner.get('/payroll/components')).body.data;
    const res = await owner.post('/payroll/employees', {
      employeeCode: 'E001', firstName: 'Dara', lastName: 'Sok', hireDate: '2024-01-01', taxResidency: 'resident', dependents: 2, position: 'Store supervisor',
      bankName: 'ABA', bankAccountNumber: '000123456789', compensation: { salaryType: 'monthly', amount: '3000000', currency: 'KHR', effectiveFrom: '2024-01-01' },
    });
    expect(res.status).toBe(201);
    dara = res.body.data;
    await owner.post(`/payroll/employees/${dara.id}/components`, { componentId: components.find((c: any) => c.code === 'ALW-TRANSPORT').id, amount: '200000', effectiveFrom: '2024-01-01' });
    await owner.post('/payroll/employees', { employeeCode: 'E002', firstName: 'Anna', lastName: 'Lee', hireDate: '2025-06-01', taxResidency: 'non_resident', compensation: { salaryType: 'monthly', amount: '8000000', currency: 'KHR', effectiveFrom: '2025-06-01' } });
    bank = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'bank');
    const loan = await owner.post('/payroll/loans', { employeeId: dara.id, loanType: 'advance', principal: '500000', installmentAmount: '200000', disbursedDate: monthStart(), cashAccountId: bank.id });
    expect(loan.status).toBe(201);
  });

  it('calculates salary, overtime, absence, NSSF and Cambodian salary tax', async () => {
    const components = (await owner.get('/payroll/components')).body.data;
    const run = await owner.post('/payroll/runs', { name: 'Monthly payroll', periodStart: monthStart(), periodEnd: today(), paymentDate: today() });
    expect(run.status).toBe(201);
    runId = run.body.data.id;
    await owner.put(`/payroll/runs/${runId}/inputs`, {
      inputs: [
        { employeeId: dara.id, inputType: 'component', componentId: components.find((c: any) => c.code === 'BONUS').id, amount: '300000' },
        { employeeId: dara.id, inputType: 'overtime_hours', quantity: '4' },
        { employeeId: dara.id, inputType: 'absence_days', quantity: '1' },
      ],
    });
    const calc = await owner.post(`/payroll/runs/${runId}/calculate`);
    expect(calc.status).toBe(200);
    const slip = calc.body.data.payslips.find((p: any) => p.employeeId === dara.id);
    // base 3,000,000 − absence 115,385 + transport 200,000 + bonus 300,000 + OT 86,538 = 3,471,153
    expect(slip).toMatchObject({ baseSalary: '3000000.0000', absenceDeduction: '115385.0000', grossEarnings: '3471153.0000', taxableSalary: '3471153.0000' });
    // Tax base 3,471,153 − 2 × 150,000 = 3,171,153 → 25,000 + 10% × 1,171,153 = 142,115
    expect(slip).toMatchObject({ taxBaseKhr: '3171153.0000', salaryTax: '142115.0000', loanRepayments: '200000.0000' });
    // Pension capped at the KHR 1,500,000 ceiling → 30,000 employee share
    const items = (await owner.get(`/payroll/runs/${runId}/payslips/${slip.id}`)).body.data.items;
    expect(items.find((i: any) => i.itemType === 'employee_contribution' && i.code === 'NSSF-PENSION').amount).toBe('30000.0000');
    expect(slip.netPay).toBe('3099038.0000'); // 3,471,153 − 142,115 − 30,000 − 200,000
    const anna = calc.body.data.payslips.find((p: any) => p.employeeId !== dara.id);
    expect(anna.salaryTax).toBe('1600000.0000'); // non-resident flat 20%
    expect(anna.taxBaseKhr).toBe('8000000.0000');
  });

  it('requires approval permission; approval posts a balanced accrual; payment settles it', async () => {
    const { client: officer } = await createStaff(ctx, owner, ['payroll_officer']);
    expect((await officer.get(`/payroll/runs/${runId}`)).status).toBe(200);
    expect((await officer.post(`/payroll/runs/${runId}/approve`)).status).toBe(403);
    expect((await owner.post(`/payroll/runs/${runId}/pay`, { cashAccountId: bank.id })).status).toBe(422);
    const approved = await owner.post(`/payroll/runs/${runId}/approve`);
    expect(approved.body.data.status).toBe('approved');
    const accrual = (await owner.get(`/finance/journals/${approved.body.data.accrualEntryId}`)).body.data;
    expect(accrual.totalDebit).toBe(accrual.totalCredit);
    const b = byAccount(accrual);
    expect(b['2230']).toBe(-(142115 + 1600000)); // salary tax payable
    expect(b['1420']).toBe(-200000); // advance repaid
    const loans = (await owner.get(`/payroll/employees/${dara.id}`)).body.data.loans;
    expect(loans[0].outstandingBalance).toBe('300000.0000');
    expect((await owner.post(`/payroll/runs/${runId}/calculate`)).status).toBe(422); // final after approval
    const paid = await owner.post(`/payroll/runs/${runId}/pay`, { cashAccountId: bank.id });
    expect(paid.body.data.status).toBe('paid');
    const tb = (await owner.get('/finance/trial-balance')).body.data;
    expect(tb.balanced).toBe(true);
    const payable = tb.rows.find((r: any) => r.code === '2300');
    expect([payable.closingDebit, payable.closingCredit]).toEqual(['0.0000', '0.0000']);
    const summary = (await owner.get('/payroll/summary')).body.data;
    expect(summary[0]).toMatchObject({ employees: 2, salaryTax: '1742115.0000' });
  });

  it('masks bank details for users without payroll management rights and prevents duplicate runs', async () => {
    const viewerRole = await owner.post('/roles', { name: 'Payroll viewer', permissions: ['employees.view', 'payroll.view'] });
    expect(viewerRole.status).toBe(201);
    const email = `pv-${Date.now()}@example.com`;
    await owner.post('/users', { name: 'PV', email, temporaryPassword: 'temporary-pass-1', roleIds: [viewerRole.body.data.id] });
    const viewer = await ctx.signIn(email, 'temporary-pass-1', owner.orgId!);
    await viewer.post('/me/password', { currentPassword: 'temporary-pass-1', newPassword: 'correct-horse-battery-staple' });
    expect((await viewer.get(`/payroll/employees/${dara.id}`)).body.data.bankAccountNumber).toBe('•••• 6789');
    expect((await owner.get(`/payroll/employees/${dara.id}`)).body.data.bankAccountNumber).toBe('000123456789');
    expect((await owner.post('/payroll/runs', { name: 'Again', periodStart: monthStart(), periodEnd: today(), paymentDate: today() })).status).toBe(409);
  });
});
