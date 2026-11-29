import { sql, type SQL } from 'drizzle-orm';
import { addDays, startOfBusinessDay } from '@bms/shared';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';

export interface MovementQuery {
  productId?: string;
  locationId?: string;
  type?: string;
  userId?: string;
  from?: string;
  to?: string;
  search?: string;
  page: number;
  pageSize: number;
}

export class InventoryQueries {
  constructor(private readonly scope: ServiceScope) {}

  /** Cost columns are only visible with Finance costing + costing.view. */
  get showCosts() {
    return hasFeature(this.scope.tenant, 'finance.costing', 'read') && can(this.scope.tenant, 'costing.view');
  }

  async movements(q: MovementQuery) {
    const t = this.scope.tenant;
    const conds: SQL[] = [sql`m.organization_id = ${t.organizationId}`];
    if (q.productId) conds.push(sql`m.product_id = ${q.productId}`);
    if (q.locationId) conds.push(sql`m.location_id = ${q.locationId}`);
    if (q.type) conds.push(sql`m.movement_type = ${q.type}`);
    if (q.userId) conds.push(sql`m.created_by = ${q.userId}`);
    if (q.from) conds.push(sql`m.occurred_at >= ${startOfBusinessDay(q.from, t.organization.timezone).toISOString()}`);
    if (q.to) conds.push(sql`m.occurred_at < ${startOfBusinessDay(addDays(q.to, 1), t.organization.timezone).toISOString()}`);
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(sql`(p.name ILIKE ${like} OR p.sku ILIKE ${like} OR m.reference_no ILIKE ${like} OR m.reason ILIKE ${like})`);
    }
    const rows = rowsOf<Record<string, unknown>>(
      await this.scope.db.execute(sql`
        SELECT m.id, m.movement_type, m.quantity::text, m.quantity_after::text, m.unit_cost::text, m.total_cost::text,
               m.reason, m.reference_type, m.reference_id, m.reference_no, m.occurred_at, m.created_at,
               p.id AS product_id, p.name AS product_name, p.sku, l.name AS location_name, u.name AS user_name,
               count(*) OVER()::int AS total_count
        FROM inventory_movements m
        JOIN products p ON p.id = m.product_id
        JOIN locations l ON l.id = m.location_id
        LEFT JOIN "user" u ON u.id = m.created_by
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY m.occurred_at DESC, m.created_at DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    const showCosts = this.showCosts;
    return {
      total: rows.length ? Number(rows[0]!.total_count) : 0,
      rows: rows.map((r) => ({
        id: r.id, type: r.movement_type, quantity: r.quantity, quantityAfter: r.quantity_after,
        unitCost: showCosts ? r.unit_cost : undefined, totalCost: showCosts ? r.total_cost : undefined,
        reason: r.reason, referenceType: r.reference_type, referenceId: r.reference_id, referenceNo: r.reference_no,
        occurredAt: r.occurred_at, productId: r.product_id, productName: r.product_name, sku: r.sku,
        locationName: r.location_name, userName: r.user_name,
      })),
    };
  }

  async summary() {
    const orgId = this.scope.tenant.organizationId;
    const [row] = rowsOf<Record<string, string>>(
      await this.scope.db.execute(sql`
        WITH s AS (SELECT product_id, sum(quantity) AS qty, sum(total_value) AS value FROM inventory_balances WHERE organization_id = ${orgId} GROUP BY product_id)
        SELECT count(*) FILTER (WHERE p.status = 'active' AND NOT p.has_variants)::int AS products,
               coalesce(sum(s.qty) FILTER (WHERE p.status = 'active'), 0)::text AS total_quantity,
               coalesce(sum(s.value) FILTER (WHERE p.status = 'active'), 0)::text AS total_value,
               count(*) FILTER (WHERE p.status = 'active' AND p.track_inventory AND p.product_type = 'stock' AND NOT p.has_variants AND p.min_stock > 0 AND coalesce(s.qty,0) <= p.min_stock AND coalesce(s.qty,0) > 0)::int AS low_stock,
               count(*) FILTER (WHERE p.status = 'active' AND p.track_inventory AND p.product_type = 'stock' AND NOT p.has_variants AND coalesce(s.qty,0) <= 0)::int AS out_of_stock
        FROM products p LEFT JOIN s ON s.product_id = p.id WHERE p.organization_id = ${orgId}`),
    );
    return {
      products: Number(row?.products ?? 0),
      totalQuantity: row?.total_quantity ?? '0',
      totalValue: this.showCosts ? (row?.total_value ?? '0') : undefined,
      lowStock: Number(row?.low_stock ?? 0),
      outOfStock: Number(row?.out_of_stock ?? 0),
    };
  }
}
