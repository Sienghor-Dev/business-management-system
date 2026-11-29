import { and, asc, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type AccountValues = Omit<typeof tables.accounts.$inferInsert, 'organizationId'>;

/** Chart of accounts and posting-role mappings. */
export class AccountRepository extends TenantRepository {
  private account(id: string) {
    return and(eq(tables.accounts.id, id), eq(tables.accounts.organizationId, this.organizationId));
  }

  /** Accounts with posted debit/credit totals and balance (optionally as of a date). */
  async withBalances(asOf?: string) {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT a.id, a.code, a.name, a.account_type AS "accountType", a.subtype, a.parent_id AS "parentId", a.normal_balance AS "normalBalance",
               a.is_postable AS "isPostable", a.is_system AS "isSystem", a.active, a.description,
               coalesce(sum(l.debit), 0)::text AS debit, coalesce(sum(l.credit), 0)::text AS credit,
               (CASE WHEN a.normal_balance = 'debit' THEN coalesce(sum(l.debit) - sum(l.credit), 0) ELSE coalesce(sum(l.credit) - sum(l.debit), 0) END)::text AS balance,
               (SELECT array_agg(m.mapping_key) FROM account_mappings m WHERE m.account_id = a.id) AS mappings
        FROM accounts a
        LEFT JOIN journal_lines l ON l.account_id = a.id AND l.organization_id = a.organization_id ${asOf ? sql`AND l.entry_date <= ${asOf}` : sql``}
        WHERE a.organization_id = ${this.organizationId}
        GROUP BY a.id ORDER BY a.code`),
    );
  }

  async find(id: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.accounts).where(this.account(id));
    const [a] = opts.lock ? await q.for('update') : await q;
    return a ?? null;
  }

  async insert(values: AccountValues) {
    const [a] = await this.db.insert(tables.accounts).values({ ...values, organizationId: this.organizationId }).returning();
    return a!;
  }

  async update(id: string, values: Partial<AccountValues>) {
    const [a] = await this.db.update(tables.accounts).set(values).where(this.account(id)).returning();
    return a!;
  }

  async postingCount(id: string) {
    const [r] = rowsOf<{ n: number }>(await this.db.execute(sql`SELECT count(*)::int AS n FROM journal_lines WHERE organization_id = ${this.organizationId} AND account_id = ${id}`));
    return r?.n ?? 0;
  }

  mappings() {
    return this.db
      .select({ key: tables.accountMappings.mappingKey, accountId: tables.accountMappings.accountId, code: tables.accounts.code, name: tables.accounts.name })
      .from(tables.accountMappings)
      .innerJoin(tables.accounts, eq(tables.accounts.id, tables.accountMappings.accountId))
      .where(eq(tables.accountMappings.organizationId, this.organizationId))
      .orderBy(asc(tables.accountMappings.mappingKey));
  }

  /** Point a posting role at an account; mapped accounts become system accounts. */
  async setMapping(mappingKey: string, accountId: string) {
    await this.db
      .insert(tables.accountMappings)
      .values({ organizationId: this.organizationId, mappingKey: mappingKey as never, accountId })
      .onConflictDoUpdate({ target: [tables.accountMappings.organizationId, tables.accountMappings.mappingKey], set: { accountId } });
    await this.db.update(tables.accounts).set({ isSystem: true }).where(this.account(accountId));
  }
}
