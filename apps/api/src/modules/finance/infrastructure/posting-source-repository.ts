import { and, desc, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

/**
 * Read adapter over the operational documents (sales, refunds, stock movements)
 * that the ledger posts from. Finance reads them; it never writes them.
 */
export class PostingSourceRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  /** True once the Finance foundation (chart of accounts, mappings) exists for this business. */
  async ledgerInitialized() {
    const [row] = await this.db.select({ at: tables.financeSettings.initializedAt }).from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, this.org));
    return !!row?.at;
  }

  async sale(id: string) {
    const [s] = await this.db.select().from(tables.sales).where(and(eq(tables.sales.id, id), eq(tables.sales.organizationId, this.org)));
    if (!s) return null;
    const [lines, payments, change] = await Promise.all([
      this.db.select().from(tables.saleLines).where(and(eq(tables.saleLines.organizationId, this.org), eq(tables.saleLines.saleId, id))),
      this.db.select().from(tables.salePayments).where(and(eq(tables.salePayments.organizationId, this.org), eq(tables.salePayments.saleId, id))),
      this.db.select().from(tables.saleChange).where(and(eq(tables.saleChange.organizationId, this.org), eq(tables.saleChange.saleId, id))),
    ]);
    return { sale: s, lines, payments, change };
  }

  async refund(id: string) {
    const [r] = await this.db.select().from(tables.saleRefunds).where(and(eq(tables.saleRefunds.id, id), eq(tables.saleRefunds.organizationId, this.org)));
    if (!r) return null;
    const lines = await this.db
      .select({ r: tables.saleRefundLines, taxCodeId: tables.saleLines.taxCodeId })
      .from(tables.saleRefundLines)
      .innerJoin(tables.saleLines, eq(tables.saleLines.id, tables.saleRefundLines.saleLineId))
      .where(and(eq(tables.saleRefundLines.organizationId, this.org), eq(tables.saleRefundLines.refundId, id)));
    const [sale] = await this.db.select({ customerId: tables.sales.customerId }).from(tables.sales).where(and(eq(tables.sales.id, r.saleId), eq(tables.sales.organizationId, this.org)));
    return { refund: r, lines, customerId: sale?.customerId ?? null };
  }

  /**
   * Ledger account holding cash of `currency`: the register drawer for that currency when a session is open
   * (falling back to the register's main account), otherwise the default cash account in that currency.
   */
  async cashLedgerAccount(cashSessionId: string | null, currency: string) {
    if (cashSessionId) {
      const [drawer] = await this.db
        .select({ ledger: tables.cashAccounts.ledgerAccountId })
        .from(tables.cashSessionCurrencies)
        .innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, tables.cashSessionCurrencies.cashAccountId))
        .where(and(eq(tables.cashSessionCurrencies.sessionId, cashSessionId), eq(tables.cashSessionCurrencies.organizationId, this.org), eq(tables.cashSessionCurrencies.currency, currency)));
      if (drawer) return drawer.ledger;
      const [row] = await this.db
        .select({ ledger: tables.cashAccounts.ledgerAccountId })
        .from(tables.cashSessions)
        .innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, tables.cashSessions.cashAccountId))
        .where(and(eq(tables.cashSessions.id, cashSessionId), eq(tables.cashSessions.organizationId, this.org)));
      if (row) return row.ledger;
    }
    const [acc] = await this.db
      .select({ ledger: tables.cashAccounts.ledgerAccountId })
      .from(tables.cashAccounts)
      .where(and(eq(tables.cashAccounts.organizationId, this.org), eq(tables.cashAccounts.accountKind, 'cash'), eq(tables.cashAccounts.currency, currency), eq(tables.cashAccounts.active, true)))
      .orderBy(desc(tables.cashAccounts.isDefault))
      .limit(1);
    return acc?.ledger ?? null;
  }

  /** Output/input accounts configured on each tax code. */
  async taxCodeAccounts() {
    const rows = await this.db
      .select({ id: tables.taxCodes.id, output: tables.taxCodes.outputAccountId, input: tables.taxCodes.inputAccountId, recoverable: tables.taxCodes.inputRecoverable })
      .from(tables.taxCodes)
      .where(eq(tables.taxCodes.organizationId, this.org));
    return new Map(rows.map((r) => [r.id, { output: r.output, input: r.input, recoverable: r.recoverable }]));
  }

  /** Net value change of the stock movements of one operation or count. */
  async movementValue(referenceType: string, referenceId: string) {
    const [row] = rowsOf<{ value: string; no: string | null; at: string | null }>(
      await this.db.execute(sql`SELECT coalesce(sum(total_cost), 0)::text AS value, max(reference_no) AS no, max(occurred_at)::text AS at
        FROM inventory_movements WHERE organization_id = ${this.org} AND reference_type = ${referenceType} AND reference_id = ${referenceId}`),
    );
    return row ?? { value: '0', no: null, at: null };
  }
}
