import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

describe('AUD-PAY NSSF employer contributions', () => {
  it('health care (2.6%) and occupational risk (0.8%) use the same KHR 600,000–1,500,000 contributory wage band as pension', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const e = await owner.post('/payroll/employees', { employeeCode: 'M1', firstName: 'Manager', lastName: 'One', hireDate: '2024-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: '4000000', currency: 'KHR', effectiveFrom: '2024-01-01' } });
    expect(e.status).toBe(201);
    const run = (await owner.post('/payroll/runs', { name: 'Nov', periodStart: `${today().slice(0, 7)}-01`, periodEnd: today(), paymentDate: today() })).body.data;
    const calc = await owner.post(`/payroll/runs/${run.id}/calculate`);
    expect(calc.status).toBe(200);
    const slip = calc.body.data.payslips[0];
    const items = (await owner.get(`/payroll/runs/${run.id}/payslips/${slip.id}`)).body.data.items;
    const employer = Object.fromEntries(items.filter((i: any) => i.itemType === 'employer_contribution').map((i: any) => [i.code, Number(i.amount)]));
    // Expected at the 1,500,000 ceiling: pension 30,000 · health 39,000 · occupational risk 12,000 (total 81,000)
    expect(employer).toEqual({ 'NSSF-PENSION': 30000, 'NSSF-HC': 39000, 'NSSF-OR': 12000 });
  });
});
