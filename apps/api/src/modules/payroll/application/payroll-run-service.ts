import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, NotFoundError, currencyDecimals, dec, div, gt, max, min, mul, neg, round, sub, sum, toMoney, toQuantity, type DecimalInput } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { PostingService, type PostingLine } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { contributions, latestVersionPerCode, salaryTax } from '../domain/salary-tax';
import { PayrollRepository } from '../infrastructure/payroll-repository';

const OVERTIME_MULTIPLIER = '1.5'; // Labour Law: normal overtime at 150%

interface Item { componentId: string | null; loanId?: string | null; code: string; name: string; itemType: 'earning' | 'deduction' | 'reimbursement' | 'tax' | 'employee_contribution' | 'employer_contribution' | 'loan_repayment'; taxable: boolean; amount: string; accountId?: string | null; meta?: Record<string, unknown> }

export class PayrollRunService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new PayrollRepository(db, this.orgId);
  }

  private lock(tx: DbExecutor, id: string) {
    return this.repo(tx).lockRun(id);
  }

  async create(input: { name: string; periodStart: string; periodEnd: string; paymentDate: string; currency?: string; taxExchangeRate?: string; employeeIds?: string[]; notes?: string | null }) {
    if (input.periodEnd < input.periodStart) throw new BusinessRuleError('The period end must be after its start');
    const base = this.scope.tenant.organization.baseCurrency;
    const currency = input.currency ?? base;
    if (currency !== base && base !== 'KHR') throw new BusinessRuleError(`Payroll must be in ${base}`);
    if (currency !== 'KHR' && !input.taxExchangeRate) throw new BusinessRuleError('Enter the KHR exchange rate used for salary tax (official GDT rate for the month)');
    const id = await this.scope.db.transaction(async (tx) => {
      const runNo = await nextDocumentNumber(tx, this.orgId, 'payroll_run');
      const run = await this.repo(tx).insertRun({ runNo, name: input.name, periodStart: input.periodStart, periodEnd: input.periodEnd, paymentDate: input.paymentDate, currency, taxExchangeRate: currency === 'KHR' ? '1' : input.taxExchangeRate!, employeeIds: input.employeeIds ?? null, notes: input.notes ?? null, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'payroll.created', entityType: 'payroll_run', entityId: run.id, summary: `Payroll ${runNo} (${input.periodStart} – ${input.periodEnd}) created` });
      return run.id;
    });
    return this.get(id);
  }

  async saveInputs(id: string, inputs: { employeeId: string; inputType: 'component' | 'overtime_hours' | 'absence_days' | 'worked_units'; componentId?: string | null; amount?: string | null; quantity?: string | null; note?: string | null }[]) {
    await this.scope.db.transaction(async (tx) => {
      const run = await this.lock(tx, id);
      if (!['draft', 'calculated'].includes(run.status)) throw new BusinessRuleError('Inputs can only change before approval');
      await this.repo(tx).replaceInputs(id, inputs.map((i) => ({ ...i, componentId: i.componentId ?? null, amount: i.amount ? toMoney(i.amount) : null, quantity: i.quantity ? toQuantity(i.quantity) : null, note: i.note ?? null })));
      await this.repo(tx).updateRun(id, { status: 'draft' });
    });
    return this.get(id);
  }

  private async taxConfig(tx: DbExecutor, date: string) {
    const repo = this.repo(tx);
    const { schemes, contributions: contrib } = await repo.taxConfiguration(date);
    const resident = schemes.find((s) => s.schemeType === 'resident_salary');
    const nonResident = schemes.find((s) => s.schemeType === 'non_resident_salary');
    const fbt = schemes.find((s) => s.schemeType === 'fringe_benefit');
    if (!resident || !nonResident || !fbt) throw new BusinessRuleError(`Salary tax configuration missing for ${date}. Check Tax → Salary tax.`);
    const brackets = await repo.brackets(resident.id);
    // Rows are ordered newest first: keep the first (latest effective) version of each scheme.
    // `new Map(entries)` would keep the last, i.e. the OLDEST version (found while fixing F-11).
    const latest = latestVersionPerCode(contrib);
    return { resident, nonResident, fbt, brackets, contributions: latest };
  }

  /** Calculate (or recalculate) payslips for every employee in the run. */
  async calculate(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const run = await this.lock(tx, id);
      if (!['draft', 'calculated'].includes(run.status)) throw new BusinessRuleError(`A ${run.status} payroll cannot be recalculated`);
      const d = currencyDecimals(run.currency);
      const r = (v: DecimalInput) => round(v, d);
      const toKhr = run.taxExchangeRate;
      const cfg = await this.taxConfig(tx, run.periodEnd);
      const repo = this.repo(tx);
      const employees = await repo.eligibleEmployees(run.periodStart, run.periodEnd, run.employeeIds);
      if (!employees.length) throw new BusinessRuleError('No employees are eligible for this period');
      const inputs = await repo.inputs(id);
      const components = await repo.payComponents();
      const compById = new Map(components.map((c) => [c.id, c]));
      const otComponent = components.find((c) => c.code === 'OT');
      await repo.deletePayslips(id);
      const problems: string[] = [];
      const totals = { gross: dec(0), deductions: dec(0), tax: dec(0), net: dec(0), employer: dec(0) };

      for (const e of employees) {
        const label = `${e.employeeCode} ${e.firstName} ${e.lastName}`;
        const comp = await repo.compensationOn(e.id, run.periodEnd);
        if (!comp) { problems.push(`${label}: no salary set`); continue; }
        if (comp.currency !== run.currency) { problems.push(`${label}: paid in ${comp.currency}, run is in ${run.currency}`); continue; }
        const mine = inputs.filter((i) => i.employeeId === e.id);
        const qty = (t: string) => sum(mine.filter((i) => i.inputType === t).map((i) => i.quantity ?? '0'));
        const hoursPerMonth = comp.standardDaysPerMonth * comp.standardHoursPerDay;
        const hourly = comp.salaryType === 'monthly' ? div(comp.amount, hoursPerMonth) : comp.salaryType === 'daily' ? div(comp.amount, comp.standardHoursPerDay) : dec(comp.amount);
        const workedInput = mine.some((i) => i.inputType === 'worked_units') ? qty('worked_units') : null;
        const workedUnits = comp.salaryType === 'daily' ? (workedInput ?? dec(comp.standardDaysPerMonth)) : comp.salaryType === 'hourly' ? (workedInput ?? dec(hoursPerMonth)) : null;
        const base = r(comp.salaryType === 'monthly' ? comp.amount : mul(comp.amount, workedUnits!));
        const absenceDays = qty('absence_days');
        const absence = comp.salaryType === 'monthly' ? r(min(base, mul(div(comp.amount, comp.standardDaysPerMonth), absenceDays))) : dec(0);
        const otHours = qty('overtime_hours');
        const items: Item[] = [];
        if (gt(otHours, 0)) items.push({ componentId: otComponent?.id ?? null, code: 'OT', name: `Overtime ${otHours.toString()} h × 150%`, itemType: 'earning', taxable: true, amount: r(mul(mul(otHours, hourly), OVERTIME_MULTIPLIER)).toFixed(4), accountId: otComponent?.accountId, meta: { hours: otHours.toString() } });
        const recurring = await repo.recurringComponents(e.id, run.periodStart, run.periodEnd);
        const componentAmounts = [...recurring.map((x) => ({ componentId: x.componentId, amount: x.amount })), ...mine.filter((i) => i.inputType === 'component' && i.componentId && i.amount).map((i) => ({ componentId: i.componentId!, amount: i.amount! }))];
        let fringe = dec(0);
        for (const ca of componentAmounts) {
          const c = compById.get(ca.componentId);
          if (!c || !c.active) continue;
          if (c.isFringeBenefit) { fringe = fringe.plus(ca.amount); items.push({ componentId: c.id, code: c.code, name: `${c.name} (benefit in kind)`, itemType: 'earning', taxable: false, amount: '0.0000', meta: { fringeValue: ca.amount } }); continue; }
          items.push({ componentId: c.id, code: c.code, name: c.name, itemType: c.componentType, taxable: c.componentType === 'earning' && c.taxable, amount: r(ca.amount).toFixed(4), accountId: c.accountId });
        }
        const earnings = sum(items.filter((i) => i.itemType === 'earning').map((i) => i.amount));
        const taxableEarnings = sum(items.filter((i) => i.itemType === 'earning' && i.taxable).map((i) => i.amount));
        const reimbursements = sum(items.filter((i) => i.itemType === 'reimbursement').map((i) => i.amount));
        const otherDeductions = sum(items.filter((i) => i.itemType === 'deduction').map((i) => i.amount));
        const gross = base.minus(absence).plus(earnings);
        const taxable = base.minus(absence).plus(taxableEarnings);

        let empContrib = dec(0);
        let erContrib = dec(0);
        let deductibleKhr = dec(0);
        if (e.socialSecurityEnrolled && cfg.contributions.length) {
          const res = contributions(mul(gross, toKhr), cfg.contributions);
          for (const [k, c] of res.entries()) {
            const rule = cfg.contributions[k]!;
            const ee = r(div(c.employee, toKhr));
            const er = r(div(c.employer, toKhr));
            if (gt(ee, 0)) items.push({ componentId: null, code: c.code, name: `${rule.name} (employee ${dec(rule.employeeRate).toString()}%)`, itemType: 'employee_contribution', taxable: false, amount: ee.toFixed(4), meta: { wageBaseKhr: c.wageBase } });
            if (gt(er, 0)) items.push({ componentId: null, code: c.code, name: `${rule.name} (employer ${dec(rule.employerRate).toString()}%)`, itemType: 'employer_contribution', taxable: false, amount: er.toFixed(4), meta: { wageBaseKhr: c.wageBase } });
            empContrib = empContrib.plus(ee);
            erContrib = erContrib.plus(er);
            if (rule.reducesTaxableSalary) deductibleKhr = deductibleKhr.plus(c.employee);
          }
        }
        const t = salaryTax({
          residency: e.taxResidency, taxableKhr: mul(taxable, toKhr), dependents: e.dependents, deductibleContributionsKhr: deductibleKhr, fringeBenefitsKhr: mul(fringe, toKhr),
          resident: { brackets: cfg.brackets.map((b) => ({ lowerBound: b.lowerBound, upperBound: b.upperBound, rate: b.rate })), dependentAllowance: cfg.resident.dependentAllowance },
          nonResidentRate: cfg.nonResident.flatRate ?? '20', fringeBenefitRate: cfg.fbt.flatRate ?? '20',
        });
        const tax = r(div(t.salaryTaxKhr, toKhr));
        const fbt = r(div(t.fringeBenefitTaxKhr, toKhr));
        if (gt(tax, 0)) items.push({ componentId: null, code: e.taxResidency === 'resident' ? 'SAL-RES' : 'SAL-NONRES', name: 'Tax on salary', itemType: 'tax', taxable: false, amount: tax.toFixed(4), meta: { taxBaseKhr: t.taxBaseKhr, taxKhr: t.salaryTaxKhr } });

        const loans = await repo.activeLoans(e.id);
        let loanRepay = dec(0);
        for (const l of loans) {
          if (l.currency !== run.currency) continue;
          const amt = min(l.installmentAmount, l.outstandingBalance);
          if (gt(amt, 0)) {
            items.push({ componentId: null, loanId: l.id, code: l.loanType === 'advance' ? 'ADVANCE' : 'LOAN', name: l.loanType === 'advance' ? 'Salary advance repayment' : 'Loan repayment', itemType: 'loan_repayment', taxable: false, amount: amt.toFixed(4) });
            loanRepay = loanRepay.plus(amt);
          }
        }
        const net = gross.plus(reimbursements).minus(tax).minus(empContrib).minus(otherDeductions).minus(loanRepay);
        if (net.lt(0)) { problems.push(`${label}: deductions exceed earnings by ${net.abs().toString()}`); continue; }
        const payslipNo = await nextDocumentNumber(tx, this.orgId, 'payslip');
        await repo.insertPayslip({
          runId: id, employeeId: e.id, payslipNo,
          employeeSnapshot: { code: e.employeeCode, name: `${e.firstName} ${e.lastName}`, position: e.position, department: e.department, residency: e.taxResidency, dependents: e.dependents, nssfNumber: e.nssfNumber, bankName: e.bankName, bankAccountNumber: e.bankAccountNumber ? `•••• ${e.bankAccountNumber.slice(-4)}` : null },
          salaryType: comp.salaryType, baseRate: toMoney(comp.amount), workedUnits: workedUnits ? toQuantity(workedUnits) : null, absenceDays: toQuantity(absenceDays), overtimeHours: toQuantity(otHours),
          baseSalary: toMoney(base), absenceDeduction: toMoney(absence), grossEarnings: toMoney(gross), taxableSalary: toMoney(taxable), taxBaseKhr: t.taxBaseKhr, salaryTax: toMoney(tax),
          fringeBenefits: toMoney(fringe), fringeBenefitTax: toMoney(fbt), employeeContributions: toMoney(empContrib), employerContributions: toMoney(erContrib),
          otherDeductions: toMoney(otherDeductions), loanRepayments: toMoney(loanRepay), reimbursements: toMoney(reimbursements), netPay: toMoney(net), paymentMethod: e.paymentMethod,
          calculation: { hourlyRate: hourly.toFixed(4), toKhr, overtimeMultiplier: OVERTIME_MULTIPLIER, taxScheme: e.taxResidency === 'resident' ? cfg.resident.code : cfg.nonResident.code, taxSchemeEffectiveFrom: e.taxResidency === 'resident' ? cfg.resident.effectiveFrom : cfg.nonResident.effectiveFrom },
        }, items.map((i) => ({ componentId: i.componentId, loanId: i.loanId ?? null, code: i.code, name: i.name, itemType: i.itemType, taxable: i.taxable, amount: i.amount, meta: { ...(i.meta ?? {}), accountId: i.accountId ?? null } })));
        totals.gross = totals.gross.plus(gross);
        totals.deductions = totals.deductions.plus(empContrib).plus(otherDeductions).plus(loanRepay);
        totals.tax = totals.tax.plus(tax);
        totals.net = totals.net.plus(net);
        totals.employer = totals.employer.plus(erContrib).plus(fbt);
      }
      if (problems.length) throw new BusinessRuleError(`Payroll cannot be calculated: ${problems.join('; ')}`, { problems });
      await repo.updateRun(id, { status: 'calculated', calculatedAt: new Date(), totalGross: toMoney(totals.gross), totalDeductions: toMoney(totals.deductions), totalTax: toMoney(totals.tax), totalNet: toMoney(totals.net), totalEmployerContributions: toMoney(totals.employer) });
      await audit(tx, this.scope, { action: 'payroll.calculated', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.runNo} calculated: ${employees.length} employee(s), net ${toMoney(totals.net)} ${run.currency}` });
    });
    return this.get(id);
  }

  private postingRate(run: { currency: string; taxExchangeRate: string }) {
    return run.currency === this.scope.tenant.organization.baseCurrency ? '1' : run.taxExchangeRate;
  }

  /** Approve: payslips become final and the payroll accrual is posted. */
  async approve(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const run = await this.lock(tx, id);
      if (run.status === 'approved' || run.status === 'paid') throw new ConflictError('This payroll is already approved');
      if (run.status !== 'calculated') throw new BusinessRuleError('Calculate the payroll before approving it');
      const repo = this.repo(tx);
      const slips = await repo.payslips(id);
      const items = await repo.payslipItems(slips.map((s) => s.id));
      const lines: PostingLine[] = [];
      const add = (line: PostingLine) => !dec(line.amount as string).eq(0) && lines.push(line);
      const basePay = sum(slips.map((s) => dec(s.baseSalary).minus(s.absenceDeduction).toString()));
      add({ account: { key: 'salary_expense' }, amount: basePay, description: 'Salaries' });
      for (const i of items) {
        const accountId = (i.meta as { accountId?: string | null } | null)?.accountId ?? null;
        if (i.itemType === 'earning' || i.itemType === 'reimbursement') add({ account: accountId ? { id: accountId } : { key: 'salary_expense' }, amount: i.amount, description: i.name });
        if (i.itemType === 'deduction') add({ account: accountId ? { id: accountId } : { key: 'other_income' }, amount: neg(i.amount), description: i.name });
        if (i.itemType === 'loan_repayment') add({ account: { key: 'employee_advances' }, amount: neg(i.amount), partyType: 'employee', partyId: slips.find((s) => s.id === i.payslipId)!.employeeId, description: i.name });
      }
      const employer = sum(slips.map((s) => s.employerContributions));
      const employee = sum(slips.map((s) => s.employeeContributions));
      const fbt = sum(slips.map((s) => s.fringeBenefitTax));
      add({ account: { key: 'employer_contribution_expense' }, amount: employer, description: 'Employer NSSF contributions' });
      add({ account: { key: 'fringe_benefit_expense' }, amount: fbt, description: 'Fringe benefit tax (employer)' });
      add({ account: { key: 'salaries_payable' }, amount: neg(sum(slips.map((s) => s.netPay))), description: 'Net pay due' });
      add({ account: { key: 'salary_tax_payable' }, amount: neg(sum(slips.map((s) => s.salaryTax))), description: 'Tax on salary withheld' });
      add({ account: { key: 'fringe_benefit_tax_payable' }, amount: neg(fbt), description: 'Fringe benefit tax' });
      add({ account: { key: 'social_security_payable' }, amount: neg(employee.plus(employer)), description: 'NSSF (employee + employer)' });
      const rate = this.postingRate(run);
      const converted = lines.map((l) => ({ ...l, amount: toMoney(round(mul(l.amount as string, rate), 4)), currency: run.currency, exchangeRate: rate, foreignAmount: rate === '1' ? undefined : l.amount }));
      const diff = sum(converted.map((l) => l.amount));
      if (!diff.eq(0)) converted.push({ account: { key: 'fx_gain_loss' }, amount: toMoney(diff.neg()), description: 'Rounding on conversion', currency: run.currency, exchangeRate: rate, foreignAmount: undefined });
      const entry = await new PostingService(tx, this.scope).post({ date: run.periodEnd, entryType: 'system', description: `Payroll ${run.runNo}: ${run.name}`, source: { type: 'payroll_run', id, event: 'approved', ref: run.runNo }, lines: converted });
      for (const i of items.filter((x) => x.itemType === 'loan_repayment' && x.loanId)) {
        const loan = await repo.lockLoan(i.loanId!);
        const balance = max(sub(loan.outstandingBalance, i.amount), 0);
        await repo.updateLoan(loan.id, { outstandingBalance: toMoney(balance), status: balance.eq(0) ? 'settled' : 'active' });
      }
      await repo.updateRun(id, { status: 'approved', approvedBy: this.scope.tenant.userId, approvedAt: new Date(), accrualEntryId: entry?.id ?? null });
      await audit(tx, this.scope, { action: 'payroll.approved', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.runNo} approved (net ${run.totalNet} ${run.currency})` });
    });
    return this.get(id);
  }

  async pay(id: string, input: { cashAccountId: string; paymentDate?: string }) {
    await this.scope.db.transaction(async (tx) => {
      const run = await this.lock(tx, id);
      if (run.status === 'paid') throw new ConflictError('This payroll is already paid');
      if (run.status !== 'approved') throw new BusinessRuleError('Approve the payroll before paying it');
      const cash = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      const rate = this.postingRate(run);
      const amount = toMoney(round(mul(run.totalNet, rate), 4));
      const entry = await new PostingService(tx, this.scope).post({
        date: input.paymentDate ?? run.paymentDate, entryType: 'system', description: `Salary payment ${run.runNo}`,
        source: { type: 'payroll_run', id, event: 'paid', ref: run.runNo },
        lines: [{ account: { key: 'salaries_payable' }, amount }, { account: { id: cash.ledgerAccountId }, amount: neg(amount), currency: run.currency, exchangeRate: rate, foreignAmount: rate === '1' ? undefined : neg(run.totalNet) }],
      });
      await this.repo(tx).updateRun(id, { status: 'paid', paidAt: new Date(), paymentEntryId: entry?.id ?? null });
      await audit(tx, this.scope, { action: 'payroll.paid', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.runNo} paid from ${cash.name}` });
    });
    return this.get(id);
  }

  async cancel(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const run = await this.lock(tx, id);
      if (!['draft', 'calculated'].includes(run.status)) throw new BusinessRuleError('Approved payrolls cannot be cancelled; post a correcting journal instead');
      await this.repo(tx).updateRun(id, { status: 'cancelled' });
      await audit(tx, this.scope, { action: 'payroll.cancelled', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.runNo} cancelled` });
    });
    return this.get(id);
  }

  list() {
    return this.repo().runs();
  }

  async get(id: string) {
    const repo = this.repo();
    const run = await repo.findRun(id);
    if (!run) throw new NotFoundError('Payroll run');
    const [payslips, inputs] = await Promise.all([repo.payslips(id), repo.inputs(id)]);
    return { ...run, payslips, inputs };
  }

  async payslip(runId: string, payslipId: string) {
    const repo = this.repo();
    const slip = await repo.findPayslip(runId, payslipId);
    if (!slip) throw new NotFoundError('Payslip');
    const run = (await repo.findRun(runId))!;
    const [items, organization] = await Promise.all([repo.payslipItems([payslipId]), repo.employerDetails()]);
    return { ...slip, items, run: { runNo: run.runNo, name: run.name, periodStart: run.periodStart, periodEnd: run.periodEnd, paymentDate: run.paymentDate, currency: run.currency, status: run.status }, organization };
  }

  summary(from: string, to: string) {
    return this.repo().summary(from, to);
  }
}
