import { and, asc, eq, lte, sql, type SQL } from 'drizzle-orm';
import { tables } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';

type ExpenseRow = typeof tables.expenses.$inferSelect;
type ExpenseValues = Omit<typeof tables.expenses.$inferInsert, 'organizationId'>;
type RecurringValues = Omit<typeof tables.recurringExpenses.$inferInsert, 'organizationId'>;
type CategoryValues = { name: string; accountId: string; description?: string | null; active: boolean };

export interface ExpenseListQuery { page: number; pageSize: number; search?: string; status: string; paymentStatus?: string; categoryId?: string; from?: string; to?: string }

export class ExpenseRepository extends TenantRepository {
  private owned<T extends { id: unknown; organizationId: unknown }>(t: T, id: string) {
    return and(eq(t.id as never, id), eq(t.organizationId as never, this.organizationId));
  }

  async lock(id: string): Promise<ExpenseRow> {
    const [e] = await this.db.select().from(tables.expenses).where(this.owned(tables.expenses, id)).for('update');
    if (!e) throw new NotFoundError('Expense');
    return e;
  }

  /** Largest own expense (base currency) a non-owner may approve. */
  async selfApprovalLimit() {
    return (await this.approvalPolicy()).selfApprovalLimit;
  }

  /** Approval policy from Finance settings (Phase 8): staff self-approval limit, self-approval policy, second-approval threshold. */
  async approvalPolicy() {
    const [s] = await this.db
      .select({ limit: tables.financeSettings.expenseSelfApprovalLimit, policy: tables.financeSettings.selfApprovalPolicy, second: tables.financeSettings.expenseSecondApprovalThreshold })
      .from(tables.financeSettings)
      .where(eq(tables.financeSettings.organizationId, this.organizationId));
    return { selfApprovalLimit: s?.limit ?? '0', selfApprovalPolicy: s?.policy ?? 'allowed', secondApprovalThreshold: s?.second ?? null };
  }

  /** Active members other than these users who can approve expenses (owners, or a role granting expenses.approve). */
  async otherApprovers(excludeUserIds: string[]) {
    const rows = rowsOf<{ n: number }>(
      await this.db.execute(sql`
        SELECT count(DISTINCT m.id)::int AS n FROM organization_members m
        WHERE m.organization_id = ${this.organizationId} AND m.status = 'active' AND m.user_id NOT IN (${sql.join(excludeUserIds.map((u) => sql`${u}`), sql`, `)})
          AND (m.is_owner OR EXISTS (SELECT 1 FROM member_roles mr JOIN role_permissions rp ON rp.role_id = mr.role_id WHERE mr.member_id = m.id AND rp.permission_code = 'expenses.approve'))`),
    );
    return rows[0]?.n ?? 0;
  }

  async findCategory(id: string) {
    const [c] = await this.db.select().from(tables.expenseCategories).where(this.owned(tables.expenseCategories, id));
    return c ?? null;
  }

  async findSupplier(id: string) {
    const [s] = await this.db.select().from(tables.suppliers).where(this.owned(tables.suppliers, id));
    return s ?? null;
  }

  async findTaxCode(id: string) {
    const [c] = await this.db.select().from(tables.taxCodes).where(this.owned(tables.taxCodes, id));
    return c ?? null;
  }

  async findWithholdingRule(id: string) {
    const [w] = await this.db.select().from(tables.withholdingTaxRules).where(this.owned(tables.withholdingTaxRules, id));
    return w ?? null;
  }

  async findAccount(id: string) {
    const [a] = await this.db.select().from(tables.accounts).where(this.owned(tables.accounts, id));
    return a ?? null;
  }

  async insert(values: ExpenseValues) {
    const [e] = await this.db.insert(tables.expenses).values({ ...values, organizationId: this.organizationId }).returning();
    return e!;
  }

  async update(id: string, values: Partial<ExpenseValues>) {
    await this.db.update(tables.expenses).set(values).where(this.owned(tables.expenses, id));
  }

  async existsForRecurringRun(recurringExpenseId: string, date: string) {
    const [x] = await this.db
      .select({ id: tables.expenses.id })
      .from(tables.expenses)
      .where(and(eq(tables.expenses.organizationId, this.organizationId), eq(tables.expenses.recurringExpenseId, recurringExpenseId), eq(tables.expenses.expenseDate, date)));
    return !!x;
  }

  async list(q: ExpenseListQuery) {
    const conds: SQL[] = [sql`e.organization_id = ${this.organizationId}`];
    if (q.status !== 'all') conds.push(sql`e.status = ${q.status}`);
    if (q.paymentStatus) conds.push(sql`e.payment_status = ${q.paymentStatus} AND e.status = 'approved'`);
    if (q.categoryId) conds.push(sql`e.category_id = ${q.categoryId}`);
    if (q.from) conds.push(sql`e.expense_date >= ${q.from}`);
    if (q.to) conds.push(sql`e.expense_date <= ${q.to}`);
    if (q.search) {
      const like = likePattern(q.search);
      conds.push(sql`(e.expense_no ILIKE ${like} OR e.description ILIKE ${like} OR e.payee_name ILIKE ${like} OR s.name ILIKE ${like})`);
    }
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT e.id, e.expense_no AS "expenseNo", e.expense_date AS "expenseDate", e.due_date AS "dueDate", e.description, e.status, e.payment_status AS "paymentStatus",
               e.currency, e.total::text AS total, e.balance_due::text AS "balanceDue", c.name AS "categoryName", coalesce(s.name, e.payee_name) AS payee,
               count(*) OVER()::int AS total_count
        FROM expenses e JOIN expense_categories c ON c.id = e.category_id LEFT JOIN suppliers s ON s.id = e.supplier_id
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY e.expense_date DESC, e.expense_no DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    return { total: rows.length ? Number(rows[0]!.total_count) : 0, rows: rows.map(({ total_count: _t, ...r }) => r) };
  }

  async detail(id: string) {
    const [row] = await this.db
      .select({ e: tables.expenses, categoryName: tables.expenseCategories.name, supplierName: tables.suppliers.name })
      .from(tables.expenses)
      .innerJoin(tables.expenseCategories, eq(tables.expenseCategories.id, tables.expenses.categoryId))
      .leftJoin(tables.suppliers, eq(tables.suppliers.id, tables.expenses.supplierId))
      .where(this.owned(tables.expenses, id));
    if (!row) throw new NotFoundError('Expense');
    const payments = await this.db
      .select({ p: tables.billPayments, account: tables.cashAccounts.name })
      .from(tables.billPayments)
      .innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, tables.billPayments.cashAccountId))
      .where(and(eq(tables.billPayments.organizationId, this.organizationId), eq(tables.billPayments.documentType, 'expense'), eq(tables.billPayments.documentId, id)));
    return { ...row.e, categoryName: row.categoryName, supplierName: row.supplierName, payments: payments.map((p) => ({ ...p.p, cashAccountName: p.account })) };
  }

  // Categories
  categories() {
    return this.db
      .select({ c: tables.expenseCategories, accountCode: tables.accounts.code, accountName: tables.accounts.name })
      .from(tables.expenseCategories)
      .innerJoin(tables.accounts, eq(tables.accounts.id, tables.expenseCategories.accountId))
      .where(eq(tables.expenseCategories.organizationId, this.organizationId))
      .orderBy(asc(tables.expenseCategories.name))
      .then((r) => r.map((x) => ({ ...x.c, accountCode: x.accountCode, accountName: x.accountName })));
  }

  async saveCategory(values: CategoryValues, id?: string) {
    const [row] = id
      ? await this.db.update(tables.expenseCategories).set(values).where(this.owned(tables.expenseCategories, id)).returning()
      : await this.db.insert(tables.expenseCategories).values({ ...values, organizationId: this.organizationId }).returning();
    return row ?? null;
  }

  // Recurring templates
  recurring() {
    return this.db.select().from(tables.recurringExpenses).where(eq(tables.recurringExpenses.organizationId, this.organizationId)).orderBy(asc(tables.recurringExpenses.nextRunDate));
  }

  dueRecurring(today: string) {
    return this.db
      .select()
      .from(tables.recurringExpenses)
      .where(and(eq(tables.recurringExpenses.organizationId, this.organizationId), eq(tables.recurringExpenses.active, true), lte(tables.recurringExpenses.nextRunDate, today)));
  }

  async saveRecurring(values: Partial<RecurringValues>, id?: string) {
    const [row] = id
      ? await this.db.update(tables.recurringExpenses).set(values).where(this.owned(tables.recurringExpenses, id)).returning()
      : await this.db.insert(tables.recurringExpenses).values({ ...(values as RecurringValues), organizationId: this.organizationId }).returning();
    return row ?? null;
  }
}
