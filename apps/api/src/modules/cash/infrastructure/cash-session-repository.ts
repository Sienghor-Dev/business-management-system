import { and, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type SessionValues = Omit<typeof tables.cashSessions.$inferInsert, 'organizationId'>;

/** Cash movements of one currency's drawer during a session, in that currency. */
export interface DrawerTotals { currency: string; cashIn: string; changeOut: string; refunds: string; payIns: string; payOuts: string }

type DrawerValues = Omit<typeof tables.cashSessionCurrencies.$inferInsert, 'organizationId'>;

export class CashSessionRepository extends TenantRepository {
  /** The cashier's open register session, if any (used to route POS cash to the register's account). */
  async openSessionIdFor(cashierId: string) {
    const [s] = await this.db
      .select({ id: tables.cashSessions.id })
      .from(tables.cashSessions)
      .where(and(eq(tables.cashSessions.organizationId, this.organizationId), eq(tables.cashSessions.cashierId, cashierId), eq(tables.cashSessions.status, 'open')));
    return s?.id ?? null;
  }

  /** The cashier's register session that was open at `at` (offline sales arrive after the fact). */
  async sessionCovering(cashierId: string, at: Date) {
    const [s] = await this.db
      .select({ id: tables.cashSessions.id, status: tables.cashSessions.status })
      .from(tables.cashSessions)
      .where(
        and(
          eq(tables.cashSessions.organizationId, this.organizationId),
          eq(tables.cashSessions.cashierId, cashierId),
          lte(tables.cashSessions.openedAt, at),
          or(isNull(tables.cashSessions.closedAt), gte(tables.cashSessions.closedAt, at)),
        ),
      )
      .orderBy(desc(tables.cashSessions.openedAt))
      .limit(1);
    return s ?? null;
  }

  private session(id: string) {
    return and(eq(tables.cashSessions.id, id), eq(tables.cashSessions.organizationId, this.organizationId));
  }

  async openSessionOf(cashierId: string) {
    const [s] = await this.db.select().from(tables.cashSessions).where(and(eq(tables.cashSessions.organizationId, this.organizationId), eq(tables.cashSessions.cashierId, cashierId), eq(tables.cashSessions.status, 'open')));
    return s ?? null;
  }

  async defaultCashAccount() {
    const [a] = await this.db
      .select()
      .from(tables.cashAccounts)
      .where(and(eq(tables.cashAccounts.organizationId, this.organizationId), eq(tables.cashAccounts.accountKind, 'cash'), eq(tables.cashAccounts.active, true)))
      .orderBy(desc(tables.cashAccounts.isDefault))
      .limit(1);
    return a ?? null;
  }

  async cashAccount(id: string) {
    const [a] = await this.db.select().from(tables.cashAccounts).where(and(eq(tables.cashAccounts.id, id), eq(tables.cashAccounts.organizationId, this.organizationId)));
    return a!;
  }

  async ledgerAccountByCode(code: string) {
    const [a] = await this.db.select().from(tables.accounts).where(and(eq(tables.accounts.organizationId, this.organizationId), eq(tables.accounts.code, code)));
    return a ?? null;
  }

  async insert(values: SessionValues) {
    const [s] = await this.db.insert(tables.cashSessions).values({ ...values, organizationId: this.organizationId }).returning();
    return s!;
  }

  async find(id: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.cashSessions).where(this.session(id));
    const [s] = opts.lock ? await q.for('update') : await q;
    return s ?? null;
  }

  async update(id: string, values: Partial<SessionValues>) {
    await this.db.update(tables.cashSessions).set(values).where(this.session(id));
  }

  async insertMovement(values: Omit<typeof tables.cashSessionMovements.$inferInsert, 'organizationId'>) {
    const [m] = await this.db.insert(tables.cashSessionMovements).values({ ...values, organizationId: this.organizationId }).returning();
    return m!;
  }

  async setMovementEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.cashSessionMovements).set({ journalEntryId }).where(and(eq(tables.cashSessionMovements.id, id), eq(tables.cashSessionMovements.organizationId, this.organizationId)));
  }

  movements(sessionId: string) {
    return this.db.select().from(tables.cashSessionMovements).where(and(eq(tables.cashSessionMovements.organizationId, this.organizationId), eq(tables.cashSessionMovements.sessionId, sessionId))).orderBy(desc(tables.cashSessionMovements.createdAt));
  }

  /** The drawers (one per currency) of a session, with their cash account names. */
  drawers(sessionId: string) {
    const d = tables.cashSessionCurrencies;
    return this.db
      .select({ d, accountName: tables.cashAccounts.name, ledgerAccountId: tables.cashAccounts.ledgerAccountId })
      .from(d)
      .innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, d.cashAccountId))
      .where(and(eq(d.organizationId, this.organizationId), eq(d.sessionId, sessionId)))
      .orderBy(d.createdAt);
  }

  async insertDrawer(values: DrawerValues) {
    await this.db.insert(tables.cashSessionCurrencies).values({ ...values, organizationId: this.organizationId }).onConflictDoNothing();
  }

  async updateDrawer(id: string, values: Partial<DrawerValues>) {
    await this.db.update(tables.cashSessionCurrencies).set(values).where(and(eq(tables.cashSessionCurrencies.id, id), eq(tables.cashSessionCurrencies.organizationId, this.organizationId)));
  }

  /** Active cash account in a currency (the default one first). */
  async cashAccountIn(currency: string) {
    const [a] = await this.db
      .select()
      .from(tables.cashAccounts)
      .where(and(eq(tables.cashAccounts.organizationId, this.organizationId), eq(tables.cashAccounts.accountKind, 'cash'), eq(tables.cashAccounts.currency, currency), eq(tables.cashAccounts.active, true)))
      .orderBy(desc(tables.cashAccounts.isDefault))
      .limit(1);
    return a ?? null;
  }

  /**
   * Per currency: cash tendered, change handed back, cash refunds (paid from the base drawer), pay-ins and
   * pay-outs during a session. Only completed sales count; a void takes its cash back out.
   */
  async drawerTotals(sessionId: string, base: string): Promise<DrawerTotals[]> {
    const org = this.organizationId;
    const rows = rowsOf<{ currency: string; kind: string; amount: string }>(
      await this.db.execute(sql`
        SELECT p.currency, 'in' AS kind, sum(p.amount)::text AS amount FROM sale_payments p JOIN sales s ON s.id = p.sale_id
          WHERE s.organization_id = ${org} AND s.cash_session_id = ${sessionId} AND s.status = 'completed' AND p.method = 'cash' GROUP BY p.currency
        UNION ALL
        SELECT c.currency, 'change', sum(c.amount)::text FROM sale_change c JOIN sales s ON s.id = c.sale_id
          WHERE s.organization_id = ${org} AND s.cash_session_id = ${sessionId} AND s.status = 'completed' GROUP BY c.currency
        UNION ALL
        SELECT ${base}::text, 'refund', sum(total - receivable_credit)::text FROM sale_refunds
          WHERE organization_id = ${org} AND cash_session_id = ${sessionId} AND method = 'cash'
        UNION ALL
        SELECT coalesce(currency, ${base}::text), movement_type, sum(amount)::text FROM cash_session_movements
          WHERE organization_id = ${org} AND session_id = ${sessionId} GROUP BY 1, 2`),
    );
    const by = new Map<string, DrawerTotals>();
    const of = (c: string) => by.get(c) ?? by.set(c, { currency: c, cashIn: '0', changeOut: '0', refunds: '0', payIns: '0', payOuts: '0' }).get(c)!;
    const field = { in: 'cashIn', change: 'changeOut', refund: 'refunds', pay_in: 'payIns', pay_out: 'payOuts' } as const;
    for (const r of rows) if (r.amount !== null) of(r.currency)[field[r.kind as keyof typeof field]] = r.amount;
    return [...by.values()];
  }

  async varianceThreshold() {
    const [s] = await this.db.select().from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, this.organizationId));
    return s?.cashVarianceApprovalThreshold ?? '0';
  }

  /** Recent sessions; `cashierId` limits to one cashier's own sessions. */
  list(cashierId: string | null) {
    const own = cashierId ? sql`AND s.cashier_id = ${cashierId}` : sql``;
    return this.db
      .execute(sql`
        SELECT s.id, s.session_no AS "sessionNo", s.status, s.opened_at AS "openedAt", s.closed_at AS "closedAt", s.opening_float::text AS "openingFloat",
               s.expected_cash::text AS "expectedCash", s.counted_cash::text AS "countedCash", s.variance::text AS variance, s.requires_approval AS "requiresApproval",
               u.name AS "cashierName", l.name AS "locationName"
        FROM cash_sessions s JOIN "user" u ON u.id = s.cashier_id JOIN locations l ON l.id = s.location_id
        WHERE s.organization_id = ${this.organizationId} ${own}
        ORDER BY s.opened_at DESC LIMIT 100`)
      .then((r) => rowsOf<Record<string, unknown>>(r));
  }

  async detail(id: string) {
    const [s] = await this.db
      .select({ s: tables.cashSessions, cashierName: tables.user.name, accountName: tables.cashAccounts.name })
      .from(tables.cashSessions)
      .innerJoin(tables.user, eq(tables.user.id, tables.cashSessions.cashierId))
      .innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, tables.cashSessions.cashAccountId))
      .where(this.session(id));
    return s ?? null;
  }
}
