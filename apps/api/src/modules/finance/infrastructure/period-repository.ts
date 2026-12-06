import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { addDays } from '@bms/shared';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

/** Accounting periods, their close/reopen history and the figures the closing checklist reviews. */
export class PeriodRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }
  private async count(query: ReturnType<typeof sql>) {
    const [r] = rowsOf<{ n: number }>(await this.db.execute(query));
    return r?.n ?? 0;
  }

  async settings() {
    const [s] = await this.db.select().from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, this.org));
    return s ?? null;
  }

  periods() {
    return this.db.select().from(tables.accountingPeriods).where(eq(tables.accountingPeriods.organizationId, this.org)).orderBy(desc(tables.accountingPeriods.startDate));
  }

  events() {
    return this.db
      .select({ e: tables.accountingPeriodEvents, actor: tables.user.name })
      .from(tables.accountingPeriodEvents)
      .innerJoin(tables.user, eq(tables.user.id, tables.accountingPeriodEvents.actorUserId))
      .where(eq(tables.accountingPeriodEvents.organizationId, this.org))
      .orderBy(desc(tables.accountingPeriodEvents.createdAt));
  }

  async find(id: string) {
    const [p] = await this.db.select().from(tables.accountingPeriods).where(and(eq(tables.accountingPeriods.id, id), eq(tables.accountingPeriods.organizationId, this.org)));
    return p ?? null;
  }

  async lock(id: string) {
    const [p] = await this.db.select().from(tables.accountingPeriods).where(and(eq(tables.accountingPeriods.id, id), eq(tables.accountingPeriods.organizationId, this.org))).for('update');
    return p ?? null;
  }

  openPeriodsBefore(startDate: string) {
    const p = tables.accountingPeriods;
    return this.db.select({ name: p.name }).from(p).where(and(eq(p.organizationId, this.org), lt(p.startDate, startDate), eq(p.status, 'open')));
  }

  closedPeriodsAfter(startDate: string) {
    const p = tables.accountingPeriods;
    return this.db.select({ name: p.name }).from(p).where(and(eq(p.organizationId, this.org), gt(p.startDate, startDate), eq(p.status, 'closed')));
  }

  async update(id: string, values: Partial<typeof tables.accountingPeriods.$inferInsert>) {
    await this.db.update(tables.accountingPeriods).set(values).where(and(eq(tables.accountingPeriods.id, id), eq(tables.accountingPeriods.organizationId, this.org)));
  }

  async insertEvent(values: Omit<typeof tables.accountingPeriodEvents.$inferInsert, 'organizationId'>) {
    await this.db.insert(tables.accountingPeriodEvents).values({ ...values, organizationId: this.org });
  }

  // Checklist figures ------------------------------------------------------
  draftEntries(from: string, to: string) {
    return this.count(sql`SELECT count(*)::int AS n FROM journal_entries WHERE organization_id = ${this.org} AND status = 'draft' AND entry_date BETWEEN ${from} AND ${to}`);
  }

  unapprovedCashSessions(through: string) {
    return this.count(sql`SELECT count(*)::int AS n FROM cash_sessions WHERE organization_id = ${this.org} AND status IN ('open', 'closed') AND opened_at < ${addDays(through, 1)}::date`);
  }

  unapprovedExpenses(from: string, to: string) {
    return this.count(sql`SELECT count(*)::int AS n FROM expenses WHERE organization_id = ${this.org} AND status IN ('draft', 'pending_approval') AND expense_date BETWEEN ${from} AND ${to}`);
  }

  /** Active bank accounts with activity up to a date, and the date each was last reconciled to. */
  async bankReconciliationStatus(through: string) {
    return rowsOf<{ name: string; last: string | null }>(
      await this.db.execute(sql`
        SELECT c.name, (SELECT max(statement_date)::text FROM bank_reconciliations r WHERE r.cash_account_id = c.id AND r.status = 'completed') AS last
        FROM cash_accounts c WHERE c.organization_id = ${this.org} AND c.account_kind = 'bank' AND c.active
          AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.organization_id = c.organization_id AND l.account_id = c.ledger_account_id AND l.entry_date <= ${through})`),
    );
  }

  /** Inventory GL balance versus the stock ledger's valuation. */
  /**
   * Stock on hand that carries no cost: received on Free, or without a cost while the product's
   * average was zero. Its sales post no cost of goods sold, so profit is overstated until valued.
   */
  async uncostedStock(limit = 20) {
    const where = sql`b.organization_id = ${this.org} AND b.quantity > 0 AND b.total_value <= 0 AND p.product_type = 'stock' AND p.track_inventory`;
    const [count] = rowsOf<{ n: number }>(await this.db.execute(sql`SELECT count(DISTINCT b.product_id)::int AS n FROM inventory_balances b JOIN products p ON p.id = b.product_id WHERE ${where}`));
    const products = rowsOf<{ productId: string; name: string; sku: string | null; quantity: string }>(
      await this.db.execute(sql`
        SELECT p.id AS "productId", p.name, p.sku, sum(b.quantity)::text AS quantity
        FROM inventory_balances b JOIN products p ON p.id = b.product_id
        WHERE ${where}
        GROUP BY p.id, p.name, p.sku ORDER BY p.name LIMIT ${limit}`),
    );
    const [s] = rowsOf<{ posted: boolean }>(await this.db.execute(sql`SELECT opening_balance_entry_id IS NOT NULL AS posted FROM finance_settings WHERE organization_id = ${this.org}`));
    return { count: count?.n ?? 0, products, openingBalancesPosted: !!s?.posted };
  }

  async inventoryLedgerVersusStock() {
    const [r] = rowsOf<{ ledger: string; stock: string }>(
      await this.db.execute(sql`
        SELECT coalesce((SELECT sum(l.debit - l.credit) FROM journal_lines l JOIN account_mappings m ON m.account_id = l.account_id WHERE m.organization_id = ${this.org} AND l.organization_id = ${this.org} AND m.mapping_key = 'inventory'), 0)::text AS ledger,
               coalesce((SELECT sum(total_value) FROM inventory_balances WHERE organization_id = ${this.org}), 0)::text AS stock`),
    );
    return r!;
  }

  /** Net balance of each income-statement account over a range, excluding earlier closing entries. */
  async incomeStatementBalances(from: string, to: string) {
    return rowsOf<{ id: string; net: string }>(
      await this.db.execute(sql`
        SELECT a.id, sum(l.debit - l.credit)::text AS net FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
        WHERE a.organization_id = ${this.org} AND a.account_type IN ('revenue', 'cogs', 'expense', 'other_income', 'other_expense')
          AND l.entry_date BETWEEN ${from} AND ${to} AND e.entry_type <> 'closing'
        GROUP BY a.id HAVING sum(l.debit - l.credit) <> 0`),
    );
  }
}
