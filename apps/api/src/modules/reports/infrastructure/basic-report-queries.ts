import { sql, type SQL } from 'drizzle-orm';
import type { ServiceScope } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';

export interface SalesReportQuery {
  from: string;
  to: string;
  groupBy?: 'day' | 'month';
  cashierId?: string;
  locationId?: string;
  categoryId?: string;
  productId?: string;
}

/** Operational (Free package) reports. Amounts are sales totals, not accounting profit. */
export class BasicReports {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private saleFilters(q: SalesReportQuery, alias = 's'): SQL {
    const a = sql.raw(alias);
    const parts: SQL[] = [sql`${a}.organization_id = ${this.orgId}`, sql`${a}.business_date BETWEEN ${q.from} AND ${q.to}`];
    if (q.cashierId) parts.push(sql`${a}.cashier_id = ${q.cashierId}`);
    if (q.locationId) parts.push(sql`${a}.location_id = ${q.locationId}`);
    return sql.join(parts, sql` AND `);
  }

  /** Daily or monthly sales summary; refunds are attributed to the day they were made. */
  async salesSummary(q: SalesReportQuery) {
    const bucket = sql.raw(q.groupBy === 'month' ? `to_char(d, 'YYYY-MM')` : `to_char(d, 'YYYY-MM-DD')`);
    const refundFilters: SQL[] = [sql`r.organization_id = ${this.orgId}`, sql`r.business_date BETWEEN ${q.from} AND ${q.to}`];
    if (q.cashierId) refundFilters.push(sql`r.created_by = ${q.cashierId}`);
    if (q.locationId) refundFilters.push(sql`s.location_id = ${q.locationId}`);
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        WITH sale_rows AS (
          SELECT s.business_date AS d, count(*) FILTER (WHERE s.status = 'completed') AS transactions,
                 count(*) FILTER (WHERE s.status = 'voided') AS voided,
                 coalesce(sum(s.subtotal) FILTER (WHERE s.status = 'completed'), 0) AS gross,
                 coalesce(sum(s.discount_total) FILTER (WHERE s.status = 'completed'), 0) AS discounts,
                 coalesce(sum(s.tax_total) FILTER (WHERE s.status = 'completed'), 0) AS tax,
                 coalesce(sum(s.total) FILTER (WHERE s.status = 'completed'), 0) AS total
          FROM sales s WHERE ${this.saleFilters(q)} GROUP BY s.business_date
        ), refund_rows AS (
          SELECT r.business_date AS d, coalesce(sum(r.total), 0) AS refunds, count(*) AS refund_count
          FROM sale_refunds r JOIN sales s ON s.id = r.sale_id WHERE ${sql.join(refundFilters, sql` AND `)} GROUP BY r.business_date
        ), days AS (SELECT d FROM sale_rows UNION SELECT d FROM refund_rows)
        SELECT ${bucket} AS period,
               coalesce(sum(sr.transactions), 0)::int AS transactions, coalesce(sum(sr.voided), 0)::int AS voided,
               coalesce(sum(sr.gross), 0)::text AS gross_sales, coalesce(sum(sr.discounts), 0)::text AS discounts,
               coalesce(sum(sr.tax), 0)::text AS tax, coalesce(sum(sr.total), 0)::text AS total_sales,
               coalesce(sum(rr.refunds), 0)::text AS refunds, coalesce(sum(rr.refund_count), 0)::int AS refund_count,
               (coalesce(sum(sr.total), 0) - coalesce(sum(rr.refunds), 0))::text AS net_sales
        FROM days LEFT JOIN sale_rows sr USING (d) LEFT JOIN refund_rows rr USING (d)
        GROUP BY 1 ORDER BY 1`),
    );
  }

  async productSales(q: SalesReportQuery) {
    const extra: SQL[] = [];
    if (q.categoryId) extra.push(sql`p.category_id = ${q.categoryId}`);
    if (q.productId) extra.push(sql`p.id = ${q.productId}`);
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT p.id AS product_id, p.name AS product_name, p.sku, c.name AS category_name,
               sum(l.quantity)::text AS quantity_sold, sum(l.refunded_quantity)::text AS quantity_refunded,
               sum(l.net_amount)::text AS net_sales, sum(l.discount_amount)::text AS discounts, sum(l.line_total)::text AS total_sales,
               count(DISTINCT s.id)::int AS transactions
        FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN products p ON p.id = l.product_id
        LEFT JOIN categories c ON c.id = p.category_id
        WHERE ${this.saleFilters(q)} AND s.status = 'completed' ${extra.length ? sql`AND ${sql.join(extra, sql` AND `)}` : sql``}
        GROUP BY p.id, p.name, p.sku, c.name
        ORDER BY sum(l.line_total) DESC`),
    );
  }

  /**
   * Item options (Advanced POS): how often each option was chosen and what it added before discounts,
   * by the names they were sold under (net of refunded units).
   */
  async optionSales(q: SalesReportQuery) {
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT o.group_name, o.option_name,
               sum(l.quantity - l.refunded_quantity)::text AS quantity_sold,
               sum((l.quantity - l.refunded_quantity) * o.price_delta)::text AS amount_added,
               count(DISTINCT s.id)::int AS transactions
        FROM sale_line_options o JOIN sale_lines l ON l.id = o.sale_line_id JOIN sales s ON s.id = l.sale_id
        WHERE ${this.saleFilters(q)} AND s.status = 'completed' ${q.productId ? sql`AND l.product_id = ${q.productId}` : sql``}
        GROUP BY o.group_name, o.option_name
        ORDER BY o.group_name, sum(l.quantity - l.refunded_quantity) DESC`),
    );
  }

  async cashierSales(q: SalesReportQuery) {
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT u.id AS cashier_id, u.name AS cashier_name,
               count(*) FILTER (WHERE s.status = 'completed')::int AS transactions,
               count(*) FILTER (WHERE s.status = 'voided')::int AS voided,
               coalesce(sum(s.total) FILTER (WHERE s.status = 'completed'), 0)::text AS total_sales,
               coalesce(sum(s.refunded_total) FILTER (WHERE s.status = 'completed'), 0)::text AS refunds,
               coalesce(sum(s.discount_total) FILTER (WHERE s.status = 'completed'), 0)::text AS discounts,
               coalesce(sum(s.tip_amount) FILTER (WHERE s.status = 'completed'), 0)::text AS tips
        FROM sales s JOIN "user" u ON u.id = s.cashier_id
        WHERE ${this.saleFilters(q)}
        GROUP BY u.id, u.name ORDER BY 4 DESC`),
    );
  }

  async paymentMethods(q: SalesReportQuery) {
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT p.method, p.currency, count(*)::int AS count, sum(p.amount)::text AS tendered, sum(p.amount_applied)::text AS applied
        FROM sale_payments p JOIN sales s ON s.id = p.sale_id
        WHERE ${this.saleFilters(q)} AND s.status = 'completed'
        GROUP BY p.method, p.currency ORDER BY 1`),
    );
  }

  async categories() {
    return rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        WITH RECURSIVE tree AS (
          SELECT id, name, parent_id, name::text AS path, 0 AS depth FROM categories WHERE organization_id = ${this.orgId} AND parent_id IS NULL
          UNION ALL SELECT c.id, c.name, c.parent_id, t.path || ' > ' || c.name, t.depth + 1 FROM categories c JOIN tree t ON c.parent_id = t.id
        )
        SELECT t.id, t.path, t.depth, c.active,
               (SELECT count(*)::int FROM products p WHERE p.category_id = t.id AND p.status = 'active') AS active_products
        FROM tree t JOIN categories c ON c.id = t.id ORDER BY t.path`),
    );
  }
}
