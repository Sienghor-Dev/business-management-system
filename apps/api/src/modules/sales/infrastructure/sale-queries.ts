import { sql, type SQL } from 'drizzle-orm';
import { addDays, startOfBusinessDay } from '@bms/shared';
import { can, type ServiceScope } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';

export class SaleQueries {
  constructor(private readonly scope: ServiceScope) {}

  async list(q: { page: number; pageSize: number; search?: string; from?: string; to?: string; status: 'completed' | 'voided' | 'all'; cashierId?: string; locationId?: string; productId?: string; customerId?: string }) {
    const t = this.scope.tenant;
    const conds: SQL[] = [sql`s.organization_id = ${t.organizationId}`];
    // Cashiers see their own sales only.
    if (!can(t, 'sales.view_all')) conds.push(sql`s.cashier_id = ${t.userId}`);
    else if (q.cashierId) conds.push(sql`s.cashier_id = ${q.cashierId}`);
    if (q.status !== 'all') conds.push(sql`s.status = ${q.status}`);
    if (q.locationId) conds.push(sql`s.location_id = ${q.locationId}`);
    if (q.customerId) conds.push(sql`s.customer_id = ${q.customerId}`);
    if (q.from) conds.push(sql`s.business_date >= ${q.from}`);
    if (q.to) conds.push(sql`s.business_date <= ${q.to}`);
    // A product with variants is sold as its variants: match those lines too.
    const lineOfProduct = q.productId
      ? sql`sl.product_id IN (SELECT p.id FROM products p WHERE p.organization_id = ${t.organizationId} AND (p.id = ${q.productId} OR p.parent_id = ${q.productId}))`
      : null;
    if (lineOfProduct) conds.push(sql`EXISTS (SELECT 1 FROM sale_lines sl WHERE sl.sale_id = s.id AND ${lineOfProduct})`);
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(sql`(s.sale_no ILIKE ${like} OR s.customer_name ILIKE ${like})`);
    }
    const rows = rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT s.id, s.sale_no, s.status, s.currency, s.total::text, s.amount_paid::text, s.refunded_total::text, s.balance_due::text,
               s.discount_total::text, s.tax_total::text, s.customer_name, s.customer_id, s.business_date, s.completed_at, s.cashier_id,
               s.loyalty_points_earned, s.loyalty_points_redeemed, s.sold_offline, s.offline_ref,
               u.name AS cashier_name, l.name AS location_name,
               (SELECT count(*)::int FROM sale_lines sl WHERE sl.sale_id = s.id) AS line_count,
               (SELECT string_agg(DISTINCT sp.method, ',') FROM sale_payments sp WHERE sp.sale_id = s.id) AS methods,
               ${lineOfProduct ? sql`(SELECT sum(sl.quantity)::text FROM sale_lines sl WHERE sl.sale_id = s.id AND ${lineOfProduct})` : sql`NULL`} AS product_quantity,
               count(*) OVER()::int AS total_count
        FROM sales s JOIN "user" u ON u.id = s.cashier_id JOIN locations l ON l.id = s.location_id
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY s.completed_at DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    return {
      total: rows.length ? Number(rows[0]!.total_count) : 0,
      rows: rows.map((r) => ({
        id: r.id, saleNo: r.sale_no, status: r.status, currency: r.currency, total: r.total, amountPaid: r.amount_paid,
        refundedTotal: r.refunded_total, balanceDue: r.balance_due, discountTotal: r.discount_total, taxTotal: r.tax_total,
        customerName: r.customer_name, businessDate: r.business_date, completedAt: r.completed_at, cashierId: r.cashier_id,
        customerId: r.customer_id, loyaltyPointsEarned: r.loyalty_points_earned, loyaltyPointsRedeemed: r.loyalty_points_redeemed, soldOffline: r.sold_offline, offlineRef: r.offline_ref,
        cashierName: r.cashier_name, locationName: r.location_name, lineCount: r.line_count, methods: (r.methods as string | null)?.split(',') ?? [],
        ...(q.productId ? { productQuantity: r.product_quantity as string } : {}),
      })),
    };
  }

  /** Today's totals for the dashboard / POS header. */
  async today() {
    const t = this.scope.tenant;
    const own = can(t, 'sales.view_all') ? sql`` : sql`AND cashier_id = ${t.userId}`;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: t.organization.timezone }).format(new Date());
    const [row] = rowsOf<Record<string, string>>(
      await this.scope.db.execute(sql`
        SELECT count(*) FILTER (WHERE status = 'completed')::int AS transactions,
               coalesce(sum(total - refunded_total) FILTER (WHERE status = 'completed'), 0)::text AS net_sales
        FROM sales WHERE organization_id = ${t.organizationId} AND business_date = ${today} ${own}`),
    );
    return { date: today, transactions: Number(row?.transactions ?? 0), netSales: row?.net_sales ?? '0' };
  }
}

export { startOfBusinessDay, addDays };
