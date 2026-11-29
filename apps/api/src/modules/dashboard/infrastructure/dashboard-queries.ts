import { sql } from 'drizzle-orm';
import { addDays, toBusinessDate } from '@bms/shared';
import { can, type ServiceScope } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';
import { InventoryQueries } from '../../inventory/infrastructure/inventory-queries';
import { SaleQueries } from '../../sales/infrastructure/sale-queries';

/** Operational dashboard: each widget is included only if the user may see it. */
export async function buildDashboard(scope: ServiceScope) {
  const t = scope.tenant;
  const orgId = t.organizationId;
  const today = toBusinessDate(new Date(), t.organization.timezone);
  const out: Record<string, unknown> = { date: today };

  if (can(t, 'stock.view') || can(t, 'products.view')) {
    const inv = new InventoryQueries(scope);
    out.inventory = await inv.summary();
    const [cat] = rowsOf<{ n: number }>(await scope.db.execute(sql`SELECT count(*)::int AS n FROM categories WHERE organization_id = ${orgId} AND active`));
    out.categories = cat?.n ?? 0;
    out.lowStockItems = rowsOf(
      await scope.db.execute(sql`
        WITH s AS (SELECT product_id, sum(quantity) AS qty FROM inventory_balances WHERE organization_id = ${orgId} GROUP BY product_id)
        SELECT p.id, p.name, p.sku, coalesce(s.qty,0)::text AS on_hand, p.min_stock::text AS min_stock
        FROM products p LEFT JOIN s ON s.product_id = p.id
        WHERE p.organization_id = ${orgId} AND p.status = 'active' AND p.track_inventory AND p.product_type = 'stock' AND NOT p.has_variants
          AND (coalesce(s.qty,0) <= 0 OR (p.min_stock > 0 AND coalesce(s.qty,0) <= p.min_stock))
        ORDER BY coalesce(s.qty,0) - p.min_stock ASC LIMIT 8`),
    );
  }
  if (can(t, 'stock.view')) {
    out.recentMovements = (await new InventoryQueries(scope).movements({ page: 1, pageSize: 8 })).rows;
  }
  if (can(t, 'sales.view') || can(t, 'sales.view_all')) {
    const sales = new SaleQueries(scope);
    out.todaySales = await sales.today();
    out.recentSales = (await sales.list({ page: 1, pageSize: 8, status: 'all' })).rows;
    const own = can(t, 'sales.view_all') ? sql`` : sql`AND cashier_id = ${t.userId}`;
    out.salesTrend = rowsOf(
      await scope.db.execute(sql`
        SELECT d::date::text AS date, coalesce(sum(s.total - s.refunded_total) FILTER (WHERE s.status = 'completed'), 0)::text AS net_sales,
               count(s.id) FILTER (WHERE s.status = 'completed')::int AS transactions
        FROM generate_series(${addDays(today, -13)}::date, ${today}::date, interval '1 day') d
        LEFT JOIN sales s ON s.business_date = d::date AND s.organization_id = ${orgId} ${own}
        GROUP BY d ORDER BY d`),
    );
  }
  return out;
}
