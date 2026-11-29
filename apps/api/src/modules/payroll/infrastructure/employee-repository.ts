import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type Org<T> = Omit<T, 'organizationId'>;
export type EmployeeValues = Omit<typeof tables.employees.$inferInsert, 'organizationId' | 'id'>;

export class EmployeeRepository extends TenantRepository {
  private emp(id: string) {
    return and(eq(tables.employees.id, id), eq(tables.employees.organizationId, this.organizationId));
  }

  /** Employees with their current compensation. */
  list() {
    return this.db
      .execute(sql`
        SELECT e.id, e.employee_code AS "employeeCode", e.first_name AS "firstName", e.last_name AS "lastName", e.position, e.department,
               e.employment_status AS "employmentStatus", e.employment_type AS "employmentType", e.tax_residency AS "taxResidency", e.hire_date AS "hireDate",
               c.salary_type AS "salaryType", c.amount::text AS "salary", c.currency
        FROM employees e
        LEFT JOIN LATERAL (SELECT * FROM employee_compensations ec WHERE ec.employee_id = e.id AND ec.organization_id = e.organization_id ORDER BY ec.effective_from DESC LIMIT 1) c ON true
        WHERE e.organization_id = ${this.organizationId} ORDER BY e.employee_code`)
      .then((r) => rowsOf<Record<string, unknown>>(r));
  }

  async find(id: string) {
    const [e] = await this.db.select().from(tables.employees).where(this.emp(id));
    return e ?? null;
  }

  /** Compensation history, recurring components and loans of an employee already loaded for this organization. */
  related(id: string) {
    const org = this.organizationId;
    return Promise.all([
      this.db.select().from(tables.employeeCompensations).where(and(eq(tables.employeeCompensations.organizationId, org), eq(tables.employeeCompensations.employeeId, id))).orderBy(desc(tables.employeeCompensations.effectiveFrom)),
      this.db
        .select({ r: tables.employeeRecurringComponents, name: tables.payComponents.name, code: tables.payComponents.code })
        .from(tables.employeeRecurringComponents)
        .innerJoin(tables.payComponents, eq(tables.payComponents.id, tables.employeeRecurringComponents.componentId))
        .where(and(eq(tables.employeeRecurringComponents.organizationId, org), eq(tables.employeeRecurringComponents.employeeId, id))),
      this.db.select().from(tables.employeeLoans).where(and(eq(tables.employeeLoans.organizationId, org), eq(tables.employeeLoans.employeeId, id))).orderBy(desc(tables.employeeLoans.disbursedDate)),
    ]);
  }

  async insert(values: EmployeeValues) {
    const [row] = await this.db.insert(tables.employees).values({ ...values, organizationId: this.organizationId }).returning();
    return row!;
  }

  async update(id: string, values: Partial<EmployeeValues>) {
    await this.db.update(tables.employees).set(values).where(this.emp(id));
  }

  async insertCompensation(values: Org<typeof tables.employeeCompensations.$inferInsert>) {
    await this.db.insert(tables.employeeCompensations).values({ ...values, organizationId: this.organizationId });
  }

  async insertRecurringComponent(values: Org<typeof tables.employeeRecurringComponents.$inferInsert>) {
    await this.db.insert(tables.employeeRecurringComponents).values({ ...values, organizationId: this.organizationId });
  }

  async findComponent(id: string) {
    const [c] = await this.db.select().from(tables.payComponents).where(and(eq(tables.payComponents.id, id), eq(tables.payComponents.organizationId, this.organizationId)));
    return c ?? null;
  }

  components() {
    return this.db.select().from(tables.payComponents).where(eq(tables.payComponents.organizationId, this.organizationId)).orderBy(asc(tables.payComponents.code));
  }

  async saveComponent(values: Org<typeof tables.payComponents.$inferInsert>, id?: string) {
    const full = { ...values, organizationId: this.organizationId };
    const [row] = id
      ? await this.db.update(tables.payComponents).set(full).where(and(eq(tables.payComponents.id, id), eq(tables.payComponents.organizationId, this.organizationId))).returning()
      : await this.db.insert(tables.payComponents).values(full).returning();
    return row ?? null;
  }

  async insertLoan(values: Org<typeof tables.employeeLoans.$inferInsert>) {
    const [l] = await this.db.insert(tables.employeeLoans).values({ ...values, organizationId: this.organizationId }).returning();
    return l!;
  }

  async setLoanEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.employeeLoans).set({ journalEntryId }).where(and(eq(tables.employeeLoans.id, id), eq(tables.employeeLoans.organizationId, this.organizationId)));
  }
}
