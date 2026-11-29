import { and, asc, eq, like, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type CashAccountRow = typeof tables.cashAccounts.$inferSelect;
type CashAccountValues = Omit<typeof tables.cashAccounts.$inferInsert, 'organizationId'>;

export class CashAccountRepository extends TenantRepository {
  /** Cash & bank accounts with ledger balance (base) and native-currency balance. */
  balances() {
    return this.db
      .execute(sql`
        SELECT c.id, c.name, c.account_kind AS "accountKind", c.currency, c.bank_name AS "bankName", c.account_number AS "accountNumber",
               c.is_default AS "isDefault", c.active, c.ledger_account_id AS "ledgerAccountId", a.code AS "ledgerCode",
               coalesce(sum(l.debit - l.credit), 0)::text AS "balanceBase",
               coalesce(sum(CASE WHEN l.currency = c.currency THEN l.foreign_debit - l.foreign_credit ELSE 0 END), 0)::text AS "balance",
               (SELECT max(r.statement_date) FROM bank_reconciliations r WHERE r.cash_account_id = c.id AND r.status = 'completed') AS "reconciledTo"
        FROM cash_accounts c JOIN accounts a ON a.id = c.ledger_account_id
        LEFT JOIN journal_lines l ON l.account_id = c.ledger_account_id AND l.organization_id = c.organization_id
        WHERE c.organization_id = ${this.organizationId}
        GROUP BY c.id, a.code ORDER BY c.is_default DESC, c.name`)
      .then((r) => rowsOf<Record<string, unknown>>(r));
  }

  /** Any cash account of this organization, active or not. */
  async find(id: string): Promise<CashAccountRow | null> {
    const [a] = await this.db.select().from(tables.cashAccounts).where(and(eq(tables.cashAccounts.id, id), eq(tables.cashAccounts.organizationId, this.organizationId)));
    return a ?? null;
  }

  async findLedgerAccount(id: string) {
    const [a] = await this.db.select().from(tables.accounts).where(and(eq(tables.accounts.id, id), eq(tables.accounts.organizationId, this.organizationId)));
    return a ?? null;
  }

  async findLedgerAccountByCode(code: string) {
    const [a] = await this.db.select().from(tables.accounts).where(and(eq(tables.accounts.organizationId, this.organizationId), eq(tables.accounts.code, code)));
    return a ?? null;
  }

  async ledgerCodesStartingWith(prefix: string) {
    const rows = await this.db.select({ code: tables.accounts.code }).from(tables.accounts).where(and(eq(tables.accounts.organizationId, this.organizationId), like(tables.accounts.code, `${prefix}%`)));
    return new Set(rows.map((r) => r.code));
  }

  async insertLedgerAccount(values: Omit<typeof tables.accounts.$inferInsert, 'organizationId'>) {
    const [a] = await this.db.insert(tables.accounts).values({ ...values, organizationId: this.organizationId }).returning();
    return a!;
  }

  async insert(values: CashAccountValues) {
    const [row] = await this.db.insert(tables.cashAccounts).values({ ...values, organizationId: this.organizationId }).returning();
    return row!;
  }

  async update(id: string, values: Partial<CashAccountValues>) {
    const [row] = await this.db.update(tables.cashAccounts).set(values).where(and(eq(tables.cashAccounts.id, id), eq(tables.cashAccounts.organizationId, this.organizationId))).returning();
    return row ?? null;
  }

  async insertTransaction(values: Omit<typeof tables.cashTransactions.$inferInsert, 'organizationId'>) {
    const [t] = await this.db.insert(tables.cashTransactions).values({ ...values, organizationId: this.organizationId }).returning();
    return t!;
  }

  async setTransactionEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.cashTransactions).set({ journalEntryId }).where(and(eq(tables.cashTransactions.id, id), eq(tables.cashTransactions.organizationId, this.organizationId)));
  }

  /** Ledger lines on a cash account's GL account (newest first). */
  ledgerLines(ledgerAccountId: string, from: string, to: string) {
    return this.db
      .execute(sql`
        SELECT l.id, l.entry_date AS date, e.entry_no AS "entryNo", e.description, e.source_type AS "sourceType", e.source_ref AS "sourceRef",
               l.debit::text AS "in", l.credit::text AS "out", l.foreign_debit::text AS "inForeign", l.foreign_credit::text AS "outForeign", l.currency,
               EXISTS (SELECT 1 FROM reconciled_lines r WHERE r.journal_line_id = l.id) AS reconciled
        FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.organization_id = ${this.organizationId} AND l.account_id = ${ledgerAccountId} AND l.entry_date BETWEEN ${from} AND ${to}
        ORDER BY l.entry_date DESC, e.entry_no DESC`)
      .then((r) => rowsOf<Record<string, unknown>>(r));
  }

  // Bank reconciliation --------------------------------------------------
  async openReconciliation(cashAccountId: string) {
    const [r] = await this.db.select().from(tables.bankReconciliations).where(and(eq(tables.bankReconciliations.organizationId, this.organizationId), eq(tables.bankReconciliations.cashAccountId, cashAccountId), eq(tables.bankReconciliations.status, 'in_progress')));
    return r ?? null;
  }

  async insertReconciliation(values: Omit<typeof tables.bankReconciliations.$inferInsert, 'organizationId'>) {
    const [r] = await this.db.insert(tables.bankReconciliations).values({ ...values, organizationId: this.organizationId }).returning();
    return r!;
  }

  async findReconciliation(id: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.bankReconciliations).where(and(eq(tables.bankReconciliations.id, id), eq(tables.bankReconciliations.organizationId, this.organizationId)));
    const [r] = opts.lock ? await q.for('update') : await q;
    return r ?? null;
  }

  /** Uncleared lines up to the statement date plus lines cleared in this reconciliation, in the account's own currency. */
  reconciliationLines(reconciliationId: string, account: CashAccountRow, baseCurrency: string, statementDate: string) {
    return this.db
      .execute(sql`
        SELECT l.id, l.entry_date AS date, e.entry_no AS "entryNo", e.description,
               (CASE WHEN l.currency = ${account.currency} AND l.currency <> ${baseCurrency} THEN l.foreign_debit - l.foreign_credit ELSE l.debit - l.credit END)::text AS amount,
               r.reconciliation_id AS "reconciliationId"
        FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        LEFT JOIN reconciled_lines r ON r.journal_line_id = l.id
        WHERE l.organization_id = ${this.organizationId} AND l.account_id = ${account.ledgerAccountId} AND l.entry_date <= ${statementDate}
          AND (r.reconciliation_id IS NULL OR r.reconciliation_id = ${reconciliationId})
        ORDER BY l.entry_date, e.entry_no`)
      .then((r) => rowsOf<Record<string, unknown>>(r));
  }

  /** Balance cleared by earlier reconciliations of the account. */
  async priorCleared(reconciliationId: string, account: CashAccountRow, baseCurrency: string) {
    const [row] = rowsOf<{ cleared: string }>(
      await this.db.execute(sql`
        SELECT coalesce(sum(CASE WHEN l.currency = ${account.currency} AND l.currency <> ${baseCurrency} THEN l.foreign_debit - l.foreign_credit ELSE l.debit - l.credit END), 0)::text AS cleared
        FROM reconciled_lines r JOIN journal_lines l ON l.id = r.journal_line_id JOIN bank_reconciliations b ON b.id = r.reconciliation_id
        WHERE b.organization_id = ${this.organizationId} AND b.cash_account_id = ${account.id} AND b.id <> ${reconciliationId}`),
    );
    return row!.cleared;
  }

  async ledgerLineOnAccount(lineId: string, ledgerAccountId: string) {
    const [l] = await this.db.select().from(tables.journalLines).where(and(eq(tables.journalLines.id, lineId), eq(tables.journalLines.organizationId, this.organizationId), eq(tables.journalLines.accountId, ledgerAccountId)));
    return l ?? null;
  }

  async markCleared(reconciliationId: string, journalLineId: string) {
    await this.db.insert(tables.reconciledLines).values({ journalLineId, reconciliationId, organizationId: this.organizationId }).onConflictDoNothing();
  }

  async unmarkCleared(reconciliationId: string, journalLineId: string) {
    await this.db.delete(tables.reconciledLines).where(and(eq(tables.reconciledLines.organizationId, this.organizationId), eq(tables.reconciledLines.journalLineId, journalLineId), eq(tables.reconciledLines.reconciliationId, reconciliationId)));
  }

  async updateReconciliation(id: string, values: Partial<typeof tables.bankReconciliations.$inferInsert>) {
    await this.db.update(tables.bankReconciliations).set(values).where(and(eq(tables.bankReconciliations.id, id), eq(tables.bankReconciliations.organizationId, this.organizationId)));
  }

  reconciliations(cashAccountId: string) {
    return this.db.select().from(tables.bankReconciliations).where(and(eq(tables.bankReconciliations.organizationId, this.organizationId), eq(tables.bankReconciliations.cashAccountId, cashAccountId))).orderBy(asc(tables.bankReconciliations.statementDate));
  }
}
