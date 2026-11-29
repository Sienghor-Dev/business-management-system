import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type RunRow = typeof tables.payrollRuns.$inferSelect;
type RunValues = Omit<typeof tables.payrollRuns.$inferInsert, 'organizationId'>;
type Org<T> = Omit<T, 'organizationId'>;

/** Payroll runs, payslips and the configuration a calculation reads. */
export class PayrollRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async lockRun(id: string): Promise<RunRow> {
    const [r] = await this.db.select().from(tables.payrollRuns).where(and(eq(tables.payrollRuns.id, id), eq(tables.payrollRuns.organizationId, this.org))).for('update');
    if (!r) throw new NotFoundError('Payroll run');
    return r;
  }

  async findRun(id: string) {
    const [r] = await this.db.select().from(tables.payrollRuns).where(and(eq(tables.payrollRuns.id, id), eq(tables.payrollRuns.organizationId, this.org)));
    return r ?? null;
  }

  async insertRun(values: RunValues) {
    const [r] = await this.db.insert(tables.payrollRuns).values({ ...values, organizationId: this.org }).returning();
    return r!;
  }

  async updateRun(id: string, values: Partial<RunValues>) {
    await this.db.update(tables.payrollRuns).set(values).where(and(eq(tables.payrollRuns.id, id), eq(tables.payrollRuns.organizationId, this.org)));
  }

  runs() {
    return this.db.select().from(tables.payrollRuns).where(eq(tables.payrollRuns.organizationId, this.org)).orderBy(desc(tables.payrollRuns.periodStart));
  }

  async replaceInputs(runId: string, inputs: Org<Omit<typeof tables.payrollInputs.$inferInsert, 'runId'>>[]) {
    await this.db.delete(tables.payrollInputs).where(and(eq(tables.payrollInputs.organizationId, this.org), eq(tables.payrollInputs.runId, runId)));
    if (inputs.length) await this.db.insert(tables.payrollInputs).values(inputs.map((i) => ({ ...i, runId, organizationId: this.org })));
  }

  inputs(runId: string) {
    return this.db.select().from(tables.payrollInputs).where(and(eq(tables.payrollInputs.organizationId, this.org), eq(tables.payrollInputs.runId, runId)));
  }

  /** Salary tax schemes, resident brackets and contribution schemes effective on a date. */
  async taxConfiguration(date: string) {
    const effective = (from: unknown, to: unknown) => and(lte(from as never, date), or(isNull(to as never), gte(to as never, date)));
    const schemes = await this.db
      .select()
      .from(tables.salaryTaxSchemes)
      .where(and(eq(tables.salaryTaxSchemes.organizationId, this.org), effective(tables.salaryTaxSchemes.effectiveFrom, tables.salaryTaxSchemes.effectiveTo)))
      .orderBy(desc(tables.salaryTaxSchemes.effectiveFrom));
    const contributions = await this.db
      .select()
      .from(tables.contributionSchemes)
      .where(and(eq(tables.contributionSchemes.organizationId, this.org), eq(tables.contributionSchemes.active, true), effective(tables.contributionSchemes.effectiveFrom, tables.contributionSchemes.effectiveTo)))
      .orderBy(desc(tables.contributionSchemes.effectiveFrom));
    return { schemes, contributions };
  }

  /** Brackets of a scheme already loaded for this organization. */
  brackets(schemeId: string) {
    return this.db.select().from(tables.salaryTaxBrackets).where(eq(tables.salaryTaxBrackets.schemeId, schemeId)).orderBy(asc(tables.salaryTaxBrackets.sortOrder));
  }

  /** Employees employed during the period (optionally a chosen subset). */
  eligibleEmployees(periodStart: string, periodEnd: string, employeeIds: string[] | null) {
    const e = tables.employees;
    return this.db
      .select()
      .from(e)
      .where(and(eq(e.organizationId, this.org), lte(e.hireDate, periodEnd), or(isNull(e.terminationDate), gte(e.terminationDate, periodStart)), employeeIds?.length ? inArray(e.id, employeeIds) : sql`${e.employmentStatus} <> 'terminated'`));
  }

  payComponents() {
    return this.db.select().from(tables.payComponents).where(eq(tables.payComponents.organizationId, this.org));
  }

  async compensationOn(employeeId: string, date: string) {
    const c = tables.employeeCompensations;
    const [row] = await this.db.select().from(c).where(and(eq(c.organizationId, this.org), eq(c.employeeId, employeeId), lte(c.effectiveFrom, date))).orderBy(desc(c.effectiveFrom)).limit(1);
    return row ?? null;
  }

  recurringComponents(employeeId: string, periodStart: string, periodEnd: string) {
    const c = tables.employeeRecurringComponents;
    return this.db.select().from(c).where(and(eq(c.organizationId, this.org), eq(c.employeeId, employeeId), lte(c.effectiveFrom, periodEnd), or(isNull(c.effectiveTo), gte(c.effectiveTo, periodStart))));
  }

  activeLoans(employeeId: string) {
    const l = tables.employeeLoans;
    return this.db.select().from(l).where(and(eq(l.organizationId, this.org), eq(l.employeeId, employeeId), eq(l.status, 'active')));
  }

  async lockLoan(id: string) {
    const [l] = await this.db.select().from(tables.employeeLoans).where(and(eq(tables.employeeLoans.id, id), eq(tables.employeeLoans.organizationId, this.org))).for('update');
    if (!l) throw new NotFoundError('Employee loan');
    return l;
  }

  async updateLoan(id: string, values: Partial<typeof tables.employeeLoans.$inferInsert>) {
    await this.db.update(tables.employeeLoans).set(values).where(and(eq(tables.employeeLoans.id, id), eq(tables.employeeLoans.organizationId, this.org)));
  }

  async deletePayslips(runId: string) {
    await this.db.delete(tables.payslips).where(and(eq(tables.payslips.organizationId, this.org), eq(tables.payslips.runId, runId)));
  }

  async insertPayslip(values: Org<typeof tables.payslips.$inferInsert>, items: Org<Omit<typeof tables.payslipItems.$inferInsert, 'payslipId'>>[]) {
    const [slip] = await this.db.insert(tables.payslips).values({ ...values, organizationId: this.org }).returning();
    if (items.length) await this.db.insert(tables.payslipItems).values(items.map((i) => ({ ...i, payslipId: slip!.id, organizationId: this.org })));
    return slip!;
  }

  payslips(runId: string) {
    return this.db.select().from(tables.payslips).where(and(eq(tables.payslips.organizationId, this.org), eq(tables.payslips.runId, runId))).orderBy(asc(tables.payslips.payslipNo));
  }

  payslipItems(payslipIds: string[]) {
    if (!payslipIds.length) return Promise.resolve([] as (typeof tables.payslipItems.$inferSelect)[]);
    return this.db.select().from(tables.payslipItems).where(and(eq(tables.payslipItems.organizationId, this.org), inArray(tables.payslipItems.payslipId, payslipIds)));
  }

  async findPayslip(runId: string, payslipId: string) {
    const [slip] = await this.db.select().from(tables.payslips).where(and(eq(tables.payslips.id, payslipId), eq(tables.payslips.runId, runId), eq(tables.payslips.organizationId, this.org)));
    return slip ?? null;
  }

  async employerDetails() {
    const [o] = await this.db.select({ name: tables.organizations.name, legalName: tables.organizations.legalName, taxId: tables.organizations.taxId, address: tables.organizations.address }).from(tables.organizations).where(eq(tables.organizations.id, this.org));
    return o!;
  }

  async summary(from: string, to: string) {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT r.run_no AS "runNo", r.name, r.period_start AS "periodStart", r.period_end AS "periodEnd", r.currency, r.status,
               count(s.id)::int AS employees, sum(s.gross_earnings)::text AS gross, sum(s.salary_tax)::text AS "salaryTax",
               sum(s.employee_contributions)::text AS "employeeContributions", sum(s.employer_contributions)::text AS "employerContributions",
               sum(s.fringe_benefit_tax)::text AS "fringeBenefitTax", sum(s.net_pay)::text AS "netPay"
        FROM payroll_runs r LEFT JOIN payslips s ON s.run_id = r.id
        WHERE r.organization_id = ${this.org} AND r.status IN ('approved', 'paid') AND r.period_end BETWEEN ${from} AND ${to}
        GROUP BY r.id ORDER BY r.period_start`),
    );
  }
}
