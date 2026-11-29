import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';
import type { DraftLine } from '../domain/journal';

type EntryValues = Omit<typeof tables.journalEntries.$inferInsert, 'organizationId'>;
interface SourceKey { type: string; id: string; event: string }

/** Journal entries, lines, account mappings and accounting periods. */
export class LedgerRepository extends TenantRepository {
  mappedAccounts(keys: string[]) {
    return this.db
      .select({ key: tables.accountMappings.mappingKey, accountId: tables.accountMappings.accountId })
      .from(tables.accountMappings)
      .where(and(eq(tables.accountMappings.organizationId, this.organizationId), inArray(tables.accountMappings.mappingKey, keys as never[])));
  }

  accountsById(ids: string[]) {
    return this.db
      .select({ id: tables.accounts.id, active: tables.accounts.active, postable: tables.accounts.isPostable, name: tables.accounts.name })
      .from(tables.accounts)
      .where(and(eq(tables.accounts.organizationId, this.organizationId), inArray(tables.accounts.id, ids)));
  }

  async periodContaining(date: string) {
    const p = tables.accountingPeriods;
    const [period] = await this.db.select().from(p).where(and(eq(p.organizationId, this.organizationId), lte(p.startDate, date), gte(p.endDate, date))).limit(1);
    return period ?? null;
  }

  /** Which of the given party ids exist in this organization for a party type. */
  async existingParties(partyType: 'customer' | 'supplier' | 'employee', ids: string[]) {
    const table = partyType === 'customer' ? tables.customers : partyType === 'supplier' ? tables.suppliers : tables.employees;
    const rows = await this.db.select({ id: table.id }).from(table).where(and(eq(table.organizationId, this.organizationId), inArray(table.id, ids)));
    return new Set(rows.map((r) => r.id));
  }

  /** End date of the latest closed period: every date up to it is locked. */
  async latestClosedPeriod() {
    const p = tables.accountingPeriods;
    const [period] = await this.db
      .select({ name: p.name, startDate: p.startDate, endDate: p.endDate, id: p.id })
      .from(p)
      .where(and(eq(p.organizationId, this.organizationId), eq(p.status, 'closed')))
      .orderBy(desc(p.endDate))
      .limit(1);
    return period ?? null;
  }

  /** Books start date, once opening balances have been posted (before that the start is provisional). */
  async lockedBooksStart() {
    const s = tables.financeSettings;
    const [row] = await this.db.select({ booksStartDate: s.booksStartDate, openingEntry: s.openingBalanceEntryId }).from(s).where(eq(s.organizationId, this.organizationId));
    return row?.openingEntry && row.booksStartDate ? row.booksStartDate : null;
  }

  /** Create a period; returns null if another transaction created it first. */
  async createPeriod(values: { name: string; startDate: string; endDate: string }) {
    const [created] = await this.db
      .insert(tables.accountingPeriods)
      .values({ ...values, organizationId: this.organizationId })
      .onConflictDoNothing()
      .returning({ id: tables.accountingPeriods.id });
    return created ?? null;
  }

  async entryForSource(source: SourceKey) {
    const e = tables.journalEntries;
    const [row] = await this.db
      .select()
      .from(e)
      .where(and(eq(e.organizationId, this.organizationId), eq(e.sourceType, source.type), eq(e.sourceId, source.id), eq(e.sourceEvent, source.event)));
    return row ?? null;
  }

  /** Insert a draft entry with its lines, then post it (the DB trigger re-validates balance, period and accounts). */
  async insertPosted(values: EntryValues, lines: DraftLine[], postedBy: string) {
    const [entry] = await this.db.insert(tables.journalEntries).values({ ...values, status: 'draft', organizationId: this.organizationId }).returning({ id: tables.journalEntries.id });
    await this.db.insert(tables.journalLines).values(lines.map((l, i) => ({ ...l, entryId: entry!.id, organizationId: this.organizationId, lineNo: i + 1, entryDate: values.entryDate })));
    await this.db.update(tables.journalEntries).set({ status: 'posted', postedAt: new Date(), postedBy }).where(and(eq(tables.journalEntries.id, entry!.id), eq(tables.journalEntries.organizationId, this.organizationId)));
    return entry!.id;
  }

  async lockEntry(id: string) {
    const [e] = await this.db.select().from(tables.journalEntries).where(and(eq(tables.journalEntries.id, id), eq(tables.journalEntries.organizationId, this.organizationId))).for('update');
    return e ?? null;
  }

  async findEntry(id: string) {
    const [e] = await this.db.select().from(tables.journalEntries).where(and(eq(tables.journalEntries.id, id), eq(tables.journalEntries.organizationId, this.organizationId)));
    return e ?? null;
  }

  entryLines(entryId: string) {
    return this.db.select().from(tables.journalLines).where(and(eq(tables.journalLines.organizationId, this.organizationId), eq(tables.journalLines.entryId, entryId)));
  }

  async markReversed(entryId: string, reversedById: string) {
    await this.db.update(tables.journalEntries).set({ reversedById }).where(and(eq(tables.journalEntries.id, entryId), eq(tables.journalEntries.organizationId, this.organizationId)));
  }
}

export interface JournalListQuery { page: number; pageSize: number; search?: string; from?: string; to?: string; sourceType?: string; accountId?: string }

/** Read side of the journal: lists and entry detail. */
export class JournalReadRepository extends TenantRepository {
  async list(q: JournalListQuery) {
    const conds: SQL[] = [sql`e.organization_id = ${this.organizationId}`, sql`e.status = 'posted'`];
    if (q.from) conds.push(sql`e.entry_date >= ${q.from}`);
    if (q.to) conds.push(sql`e.entry_date <= ${q.to}`);
    if (q.sourceType) conds.push(sql`e.source_type = ${q.sourceType}`);
    if (q.accountId) conds.push(sql`EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id = e.id AND jl.account_id = ${q.accountId})`);
    if (q.search) {
      const like = likePattern(q.search);
      conds.push(sql`(e.entry_no ILIKE ${like} OR e.description ILIKE ${like} OR e.source_ref ILIKE ${like})`);
    }
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT e.id, e.entry_no AS "entryNo", e.entry_date AS "entryDate", e.entry_type AS "entryType", e.source_type AS "sourceType", e.source_id AS "sourceId",
               e.source_ref AS "sourceRef", e.description, e.total_debit::text AS total, e.reversal_of_id AS "reversalOfId", e.reversed_by_id AS "reversedById",
               e.posted_at AS "postedAt", u.name AS "postedBy", count(*) OVER()::int AS total_count
        FROM journal_entries e LEFT JOIN "user" u ON u.id = e.posted_by
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY e.entry_date DESC, e.entry_no DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    return { total: rows.length ? Number(rows[0]!.total_count) : 0, rows: rows.map(({ total_count: _t, ...r }) => r) };
  }

  async detail(id: string) {
    const [e] = await this.db.select().from(tables.journalEntries).where(and(eq(tables.journalEntries.id, id), eq(tables.journalEntries.organizationId, this.organizationId)));
    if (!e) return null;
    const lines = await this.db
      .select({ line: tables.journalLines, code: tables.accounts.code, name: tables.accounts.name, taxCode: tables.taxCodes.code })
      .from(tables.journalLines)
      .innerJoin(tables.accounts, eq(tables.accounts.id, tables.journalLines.accountId))
      .leftJoin(tables.taxCodes, eq(tables.taxCodes.id, tables.journalLines.taxCodeId))
      .where(and(eq(tables.journalLines.organizationId, this.organizationId), eq(tables.journalLines.entryId, id)))
      .orderBy(asc(tables.journalLines.lineNo));
    return { ...e, lines: lines.map((l) => ({ ...l.line, accountCode: l.code, accountName: l.name, taxCode: l.taxCode })) };
  }
}
