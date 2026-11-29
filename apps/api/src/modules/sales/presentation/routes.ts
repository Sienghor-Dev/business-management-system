import { Hono } from 'hono';
import { z } from 'zod';
import { completeSaleSchema, quoteSaleSchema, refundSchema, saleListQuery, uuid, voidSaleSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { SaleQueries } from '../infrastructure/sale-queries';
import { SaleService } from '../application/sale-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const sales = (c: C) => new SaleService(scopeOf(c));

export const salesRoutes = new Hono<AppEnv>()
  .get('/sales', requires('sales.view', 'sales.view_all'), validate('query', saleListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await new SaleQueries(scopeOf(c)).list(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .get('/sales/today', requires('sales.view', 'sales.create'), async (c) => ok(c, await new SaleQueries(scopeOf(c)).today()))
  .post('/sales/quote', requires('sales.create'), validate('json', quoteSaleSchema), async (c) => ok(c, await sales(c).quote(c.req.valid('json'))))
  .post('/sales', requires('sales.create'), validate('json', completeSaleSchema), async (c) => {
    const key = c.req.header('idempotency-key')?.slice(0, 100) ?? null;
    const sale = await sales(c).complete(c.req.valid('json'), key);
    return sale.replayed ? ok(c, sale) : created(c, sale);
  })
  .get('/sales/:id', requires('sales.view', 'sales.view_all'), validate('param', idParam), async (c) => ok(c, await sales(c).get(c.req.valid('param').id)))
  .get('/sales/:id/receipt', requires('sales.view', 'sales.view_all'), validate('param', idParam), async (c) => ok(c, await sales(c).receipt(c.req.valid('param').id)))
  .post('/sales/:id/void', requires('sales.void'), validate('param', idParam), validate('json', voidSaleSchema), async (c) =>
    ok(c, await sales(c).void(c.req.valid('param').id, c.req.valid('json').reason)),
  )
  .post('/sales/:id/refunds', requires('sales.refund'), validate('param', idParam), validate('json', refundSchema), async (c) =>
    created(c, await sales(c).refund(c.req.valid('param').id, c.req.valid('json'))),
  );
