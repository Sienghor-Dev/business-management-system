import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { isoDate, movementListQuery, uuid } from '@bms/contracts';
import { addDays, toBusinessDate } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { InventoryQueries } from '../../inventory/infrastructure/inventory-queries';
import { ProductService } from '../../products/application/product-service';
import { toCsv } from '../../products/domain/csv';
import { BasicReports } from '../infrastructure/basic-report-queries';

const salesQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  groupBy: z.enum(['day', 'month']).default('day'),
  cashierId: z.string().max(64).optional(),
  locationId: uuid.optional(),
  categoryId: uuid.optional(),
  productId: uuid.optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

/** Default report range: the last 30 business days. */
function range(c: Context<AppEnv>, q: { from?: string; to?: string }) {
  const today = toBusinessDate(new Date(), c.get('tenant').organization.timezone);
  return { from: q.from ?? addDays(today, -29), to: q.to ?? today };
}

/** Respond with JSON or with a CSV download of the same rows. */
function respond(c: Context<AppEnv>, name: string, format: 'json' | 'csv', rows: Record<string, unknown>[], meta?: Record<string, unknown>) {
  if (format === 'csv') {
    const headers = rows.length ? Object.keys(rows[0]!) : ['no_data'];
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${name}.csv"`);
    return c.body(toCsv(headers, rows.map((r) => headers.map((h) => r[h]))));
  }
  return ok(c, rows, meta);
}

const fmt = z.object({ format: z.enum(['json', 'csv']).default('json') });

export const reportRoutes = new Hono<AppEnv>()
  .get('/reports/sales/summary', requires('reports.sales'), validate('query', salesQuery), async (c) => {
    const q = c.req.valid('query');
    const r = range(c, q);
    return respond(c, 'sales-summary', q.format, await new BasicReports(scopeOf(c)).salesSummary({ ...q, ...r }), r);
  })
  .get('/reports/sales/products', requires('reports.sales'), validate('query', salesQuery), async (c) => {
    const q = c.req.valid('query');
    const r = range(c, q);
    return respond(c, 'product-sales', q.format, await new BasicReports(scopeOf(c)).productSales({ ...q, ...r }), r);
  })
  .get('/reports/sales/options', requires('reports.sales'), requiresFeature('pos_advanced.options'), validate('query', salesQuery), async (c) => {
    const q = c.req.valid('query');
    const r = range(c, q);
    return respond(c, 'option-sales', q.format, await new BasicReports(scopeOf(c)).optionSales({ ...q, ...r }), r);
  })
  .get('/reports/sales/cashiers', requires('reports.sales'), validate('query', salesQuery), async (c) => {
    const q = c.req.valid('query');
    const r = range(c, q);
    return respond(c, 'cashier-sales', q.format, await new BasicReports(scopeOf(c)).cashierSales({ ...q, ...r }), r);
  })
  .get('/reports/sales/payments', requires('reports.sales'), validate('query', salesQuery), async (c) => {
    const q = c.req.valid('query');
    const r = range(c, q);
    return respond(c, 'payment-methods', q.format, await new BasicReports(scopeOf(c)).paymentMethods({ ...q, ...r }), r);
  })
  .get(
    '/reports/inventory/current',
    requires('reports.inventory'),
    validate('query', fmt.extend({ locationId: uuid.optional(), categoryId: uuid.optional(), stock: z.enum(['all', 'low', 'out']).default('all') })),
    async (c) => {
      const q = c.req.valid('query');
      const r = await new ProductService(scopeOf(c)).list({ status: 'active', stock: q.stock, locationId: q.locationId, categoryId: q.categoryId, includeVariantParents: false, order: 'asc', sort: 'name', limit: 100000, offset: 0 });
      const rows = r.rows.map((p) => ({
        sku: p.sku, name: p.name, category: p.categoryName, unit: p.unitCode, on_hand: p.onHand, min_stock: p.minStock,
        selling_price: p.sellingPrice, price_currency: p.currency, ...(p.stockValue !== undefined ? { stock_value: p.stockValue } : {}),
        status: !p.trackInventory ? 'not tracked' : Number(p.onHand) <= 0 ? 'out of stock' : Number(p.minStock) > 0 && Number(p.onHand) <= Number(p.minStock) ? 'low' : 'ok',
      }));
      return respond(c, q.stock === 'low' ? 'low-stock' : 'current-inventory', q.format, rows);
    },
  )
  .get('/reports/inventory/movements', requires('reports.inventory'), validate('query', movementListQuery.extend({ format: z.enum(['json', 'csv']).default('json') })), async (c) => {
    const q = c.req.valid('query');
    const r = await new InventoryQueries(scopeOf(c)).movements({ ...q, pageSize: q.format === 'csv' ? 100000 : q.pageSize });
    return respond(
      c,
      'stock-movements',
      q.format,
      r.rows.map((m) => ({ date: m.occurredAt, reference: m.referenceNo, type: m.type, sku: m.sku, product: m.productName, location: m.locationName, quantity: m.quantity, balance_after: m.quantityAfter, reason: m.reason, user: m.userName })),
      { total: r.total },
    );
  })
  .get('/reports/products', requires('reports.inventory', 'products.view'), validate('query', fmt), async (c) => {
    const products = new ProductService(scopeOf(c));
    if (c.req.valid('query').format === 'csv') {
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', 'attachment; filename="products.csv"');
      return c.body(await products.exportCsv());
    }
    const { rows, total } = await products.list({ status: 'all', stock: 'all', includeVariantParents: true, order: 'asc', limit: 10000, offset: 0 });
    return ok(c, rows, { total });
  })
  .get('/reports/categories', requires('reports.inventory', 'products.view'), validate('query', fmt), async (c) =>
    respond(c, 'categories', c.req.valid('query').format, await new BasicReports(scopeOf(c)).categories()),
  );
