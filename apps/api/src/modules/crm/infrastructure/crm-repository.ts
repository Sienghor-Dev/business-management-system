import { and, eq, sql, type SQL } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';
import { PHONE_KEY_SQL } from '../domain/customer-csv';

export type CustomerValues = Omit<typeof tables.customers.$inferInsert, 'organizationId' | 'id' | 'loyaltyPoints'>;
export type LoyaltyType = 'earn' | 'redeem' | 'earn_reversal' | 'redeem_reversal' | 'adjustment';

const phoneKeyOf = sql.raw(PHONE_KEY_SQL('c.phone'));
/** Sales that count for a customer: completed, net of refunds. */
const COUNTED = sql`s.status = 'completed'`;

/** Customers (profiles, purchase statistics) and their loyalty points. */
export class CrmRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async list(q: { page: number; pageSize: number; search?: string; tag?: string; groupId?: string; telegram?: 'linked' | 'not_linked'; sort: 'name' | 'recent' | 'spent'; status: 'active' | 'inactive' | 'all' }) {
    const conds: SQL[] = [sql`c.organization_id = ${this.org}`];
    if (q.status !== 'all') conds.push(sql`c.active = ${q.status === 'active'}`);
    if (q.tag) conds.push(sql`${q.tag} = ANY(c.tags)`);
    if (q.groupId) conds.push(sql`EXISTS (SELECT 1 FROM customer_group_members m WHERE m.group_id = ${q.groupId} AND m.customer_id = c.id)`);
    if (q.telegram) conds.push(q.telegram === 'linked' ? sql`c.telegram_chat_id IS NOT NULL` : sql`c.telegram_chat_id IS NULL`);
    if (q.search) {
      const like = likePattern(q.search);
      const digits = q.search.replace(/\D/g, '');
      conds.push(sql`(c.name ILIKE ${like} OR c.code ILIKE ${like} OR c.email ILIKE ${like} OR c.phone ILIKE ${like}${digits.length >= 3 ? sql` OR ${phoneKeyOf} LIKE ${`%${digits}%`}` : sql``})`);
    }
    const order = q.sort === 'recent' ? sql`last_visit DESC NULLS LAST, c.name` : q.sort === 'spent' ? sql`total_spent DESC, c.name` : sql`c.name`;
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT c.id, c.code, c.name, c.phone, c.email, c.tags, c.active, c.loyalty_points AS "loyaltyPoints", (c.telegram_chat_id IS NOT NULL) AS "telegramLinked",
               coalesce(st.visits, 0)::int AS visits, coalesce(st.total_spent, 0)::text AS "totalSpent", st.last_visit AS "lastVisit",
               coalesce(st.balance_due, 0)::text AS "balanceDue",
               count(*) OVER()::int AS total_count, coalesce(st.total_spent, 0) AS total_spent, st.last_visit AS last_visit
        FROM customers c
        LEFT JOIN LATERAL (
          SELECT count(*) AS visits, sum(s.total - s.refunded_total) AS total_spent, max(s.completed_at) AS last_visit, sum(s.balance_due) AS balance_due
          FROM sales s WHERE s.organization_id = c.organization_id AND s.customer_id = c.id AND ${COUNTED}
        ) st ON true
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY ${order}
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    return {
      total: rows.length ? Number(rows[0]!.total_count) : 0,
      rows: rows.map(({ total_count: _t, total_spent: _s, last_visit: _l, ...r }) => r),
    };
  }

  async find(id: string) {
    const [c] = await this.db.select().from(tables.customers).where(and(eq(tables.customers.id, id), eq(tables.customers.organizationId, this.org)));
    return c ?? null;
  }

  /** Customers already using a phone number (compared by digits), optionally ignoring one customer. */
  async findByPhoneKeys(keys: string[], exceptId?: string) {
    if (!keys.length) return [];
    return rowsOf<{ id: string; name: string; phoneKey: string }>(
      await this.db.execute(sql`
        SELECT c.id, c.name, ${phoneKeyOf} AS "phoneKey" FROM customers c
        WHERE c.organization_id = ${this.org} AND c.phone IS NOT NULL AND ${phoneKeyOf} IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)}) ${exceptId ? sql`AND c.id <> ${exceptId}` : sql``}`),
    );
  }

  async insert(values: CustomerValues) {
    const [row] = await this.db.insert(tables.customers).values({ ...values, organizationId: this.org }).returning();
    return row!;
  }

  async update(id: string, values: Partial<CustomerValues>) {
    const [row] = await this.db.update(tables.customers).set(values).where(and(eq(tables.customers.id, id), eq(tables.customers.organizationId, this.org))).returning();
    return row!;
  }

  async stats(customerId: string) {
    const [row] = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT count(*)::int AS visits, coalesce(sum(s.total - s.refunded_total), 0)::text AS "totalSpent",
               CASE WHEN count(*) > 0 THEN round(sum(s.total - s.refunded_total) / count(*), 4)::text ELSE '0' END AS "averageBasket",
               min(s.completed_at) AS "firstVisit", max(s.completed_at) AS "lastVisit", coalesce(sum(s.balance_due), 0)::text AS "balanceDue"
        FROM sales s WHERE s.organization_id = ${this.org} AND s.customer_id = ${customerId} AND ${COUNTED}`),
    );
    return row!;
  }

  /** What the customer buys most (net of refunds). */
  async topProducts(customerId: string, limit = 5) {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT sl.product_id AS "productId", max(sl.product_name) AS name, sum(sl.quantity - sl.refunded_quantity)::text AS quantity, sum(sl.line_total)::text AS amount
        FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id
        WHERE s.organization_id = ${this.org} AND s.customer_id = ${customerId} AND ${COUNTED}
        GROUP BY sl.product_id HAVING sum(sl.quantity - sl.refunded_quantity) > 0
        ORDER BY sum(sl.quantity - sl.refunded_quantity) DESC, max(sl.product_name) LIMIT ${limit}`),
    );
  }

  async allTags() {
    return rowsOf<{ tag: string; count: number }>(
      await this.db.execute(sql`SELECT t AS tag, count(*)::int AS count FROM customers c, unnest(c.tags) t WHERE c.organization_id = ${this.org} GROUP BY t ORDER BY count(*) DESC, t LIMIT 100`),
    );
  }

  async exportRows() {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT c.name, c.phone, c.email, c.birthday::text AS birthday, array_to_string(c.tags, ', ') AS tags, c.notes, c.code, c.address, c.tax_id,
               c.loyalty_points AS points, coalesce(st.visits, 0)::int AS visits, coalesce(st.total_spent, 0)::text AS total_spent, st.last_visit::text AS last_visit
        FROM customers c
        LEFT JOIN LATERAL (SELECT count(*) AS visits, sum(s.total - s.refunded_total) AS total_spent, max(s.business_date) AS last_visit FROM sales s WHERE s.organization_id = c.organization_id AND s.customer_id = c.id AND ${COUNTED}) st ON true
        WHERE c.organization_id = ${this.org} ORDER BY c.name`),
    );
  }

  // ── Loyalty ──────────────────────────────────────────────────────────

  async settings() {
    const [s] = await this.db.select().from(tables.loyaltySettings).where(eq(tables.loyaltySettings.organizationId, this.org));
    return s ?? null;
  }

  async saveSettings(values: { enabled: boolean; spendPerPoint: string; pointValue: string; minRedeemPoints: number; updatedBy: string }) {
    const [s] = await this.db
      .insert(tables.loyaltySettings)
      .values({ organizationId: this.org, ...values })
      .onConflictDoUpdate({ target: tables.loyaltySettings.organizationId, set: { ...values, updatedAt: new Date() } })
      .returning();
    return s!;
  }

  /** The customer's points, row-locked so concurrent sales cannot spend the same points twice. */
  async lockPoints(customerId: string) {
    const [c] = await this.db
      .select({ id: tables.customers.id, name: tables.customers.name, loyaltyPoints: tables.customers.loyaltyPoints })
      .from(tables.customers)
      .where(and(eq(tables.customers.id, customerId), eq(tables.customers.organizationId, this.org)))
      .for('update');
    return c ?? null;
  }

  async points(customerId: string) {
    const [c] = await this.db.select({ loyaltyPoints: tables.customers.loyaltyPoints }).from(tables.customers).where(and(eq(tables.customers.id, customerId), eq(tables.customers.organizationId, this.org)));
    return c?.loyaltyPoints ?? null;
  }

  /** Apply a change to a locked customer's balance and record it. */
  async movePoints(customerId: string, balanceBefore: number, entry: { type: LoyaltyType; points: number; saleId?: string | null; refundId?: string | null; note?: string | null; createdBy: string }) {
    const balanceAfter = balanceBefore + entry.points;
    await this.db.update(tables.customers).set({ loyaltyPoints: balanceAfter }).where(and(eq(tables.customers.id, customerId), eq(tables.customers.organizationId, this.org)));
    const [row] = await this.db
      .insert(tables.loyaltyTransactions)
      .values({
        organizationId: this.org, customerId, balanceAfter, ...entry, saleId: entry.saleId ?? null, refundId: entry.refundId ?? null, note: entry.note ?? null,
      })
      .returning();
    return row!;
  }

  async history(customerId: string, page: number, pageSize: number) {
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT lt.id, lt.type, lt.points, lt.balance_after AS "balanceAfter", lt.note, lt.created_at AS "createdAt",
               lt.sale_id AS "saleId", s.sale_no AS "saleNo", r.refund_no AS "refundNo", u.name AS "createdByName", count(*) OVER()::int AS total_count
        FROM loyalty_transactions lt
        LEFT JOIN sales s ON s.id = lt.sale_id
        LEFT JOIN sale_refunds r ON r.id = lt.refund_id
        LEFT JOIN "user" u ON u.id = lt.created_by
        WHERE lt.organization_id = ${this.org} AND lt.customer_id = ${customerId}
        ORDER BY lt.seq DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
    );
    return { total: rows.length ? Number(rows[0]!.total_count) : 0, rows: rows.map(({ total_count: _t, ...r }) => r) };
  }

  /** Points already moved for a sale, by type (to make reversals exact and idempotent). */
  async movedForSale(saleId: string, type: LoyaltyType) {
    const [r] = rowsOf<{ points: number }>(
      await this.db.execute(sql`SELECT coalesce(sum(points), 0)::int AS points FROM loyalty_transactions WHERE organization_id = ${this.org} AND sale_id = ${saleId} AND type = ${type}`),
    );
    return Math.abs(r?.points ?? 0);
  }

  /** The loyalty facts of a sale, for the sale event handlers. */
  async saleFacts(saleId: string) {
    const [s] = await this.db
      .select({
        id: tables.sales.id, saleNo: tables.sales.saleNo, customerId: tables.sales.customerId, total: tables.sales.total, refundedTotal: tables.sales.refundedTotal,
        earned: tables.sales.loyaltyPointsEarned, redeemed: tables.sales.loyaltyPointsRedeemed,
      })
      .from(tables.sales)
      .where(and(eq(tables.sales.id, saleId), eq(tables.sales.organizationId, this.org)));
    return s ?? null;
  }
}
