import { and, desc, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

export interface ForeignBalanceRow { account_id: string; code: string; account: string; party_type: 'customer' | 'supplier' | 'employee' | null; party_id: string | null; party: string | null; currency: string; foreign_balance: string; book_balance: string }

type Org<T> = Omit<T, 'organizationId'>;

/** Foreign-currency balances and the record of month-end revaluations (Plan B5). */
export class FxRevaluationRepository extends TenantRepository {
  /**
   * Balances held in another currency on asset and liability accounts (inventory is carried at cost and is
   * not revalued), per account, party and currency, as of `date`.
   */
  async foreignBalances(date: string, base: string) {
    const org = this.organizationId;
    return rowsOf<ForeignBalanceRow>(
      await this.db.execute(sql`
        SELECT l.account_id, a.code, a.name AS account, l.party_type, l.party_id, l.currency,
               sum(l.foreign_debit - l.foreign_credit)::text AS foreign_balance, sum(l.debit - l.credit)::text AS book_balance,
               max(coalesce(c.name, s.name, concat_ws(' ', e.first_name, e.last_name))) AS party
        FROM journal_lines l
        JOIN accounts a ON a.id = l.account_id
        LEFT JOIN customers c ON l.party_type = 'customer' AND c.id = l.party_id
        LEFT JOIN suppliers s ON l.party_type = 'supplier' AND s.id = l.party_id
        LEFT JOIN employees e ON l.party_type = 'employee' AND e.id = l.party_id
        WHERE l.organization_id = ${org} AND l.entry_date <= ${date} AND l.currency <> ${base}
          AND a.account_type IN ('asset', 'liability')
          AND a.id NOT IN (SELECT account_id FROM account_mappings WHERE organization_id = ${org} AND mapping_key = 'inventory')
        GROUP BY l.account_id, a.code, a.name, l.party_type, l.party_id, l.currency
        HAVING sum(l.foreign_debit - l.foreign_credit) <> 0 OR sum(l.debit - l.credit) <> 0
        ORDER BY a.code, l.currency, party`),
    );
  }

  history(periodId: string) {
    const f = tables.fxRevaluations;
    return this.db
      .select({ id: f.id, revaluationDate: f.revaluationDate, rates: f.rates, totalAdjustment: f.totalAdjustment, journalEntryId: f.journalEntryId, reversalEntryId: f.reversalEntryId, createdAt: f.createdAt, createdBy: tables.user.name })
      .from(f)
      .leftJoin(tables.user, eq(tables.user.id, f.createdBy))
      .where(and(eq(f.organizationId, this.organizationId), eq(f.periodId, periodId)))
      .orderBy(f.createdAt);
  }

  /** Rates used by the latest revaluation of a period, if any. */
  async lastRates(periodId: string) {
    const f = tables.fxRevaluations;
    const [row] = await this.db.select({ rates: f.rates }).from(f).where(and(eq(f.organizationId, this.organizationId), eq(f.periodId, periodId))).orderBy(desc(f.createdAt)).limit(1);
    return row?.rates ?? null;
  }

  async insert(values: Org<typeof tables.fxRevaluations.$inferInsert>, lines: Org<typeof tables.fxRevaluationLines.$inferInsert>[]) {
    await this.db.insert(tables.fxRevaluations).values({ ...values, organizationId: this.organizationId });
    if (lines.length) await this.db.insert(tables.fxRevaluationLines).values(lines.map((l) => ({ ...l, organizationId: this.organizationId })));
  }
}
