import { Hono } from 'hono';
import { z } from 'zod';
import { completeSaleSchema, offlineIssueResolveSchema, offlineReviewSchema, promotionSchema, promotionStatusSchema, quoteSaleSchema, refundSchema, saleListQuery, uuid, voidSaleSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { SaleQueries } from '../infrastructure/sale-queries';
import { SaleService } from '../application/sale-service';
import { PromotionService } from '../application/promotion-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const sales = (c: C) => new SaleService(scopeOf(c));

const promotions = (c: C) => new PromotionService(scopeOf(c));

export const salesRoutes = new Hono<AppEnv>()
  /** Automatic promotions, applied at the POS before manual discounts. */
  .get('/promotions', requires('promotions.view', 'promotions.manage'), async (c) => ok(c, await promotions(c).list()))
  .get('/promotions/:id', requires('promotions.view', 'promotions.manage'), validate('param', idParam), async (c) => ok(c, await promotions(c).get(c.req.valid('param').id)))
  .post('/promotions', requires('promotions.manage'), validate('json', promotionSchema), async (c) => created(c, await promotions(c).create(c.req.valid('json'))))
  .put('/promotions/:id', requires('promotions.manage'), validate('param', idParam), validate('json', promotionSchema), async (c) =>
    ok(c, await promotions(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/promotions/:id/status', requires('promotions.manage'), validate('param', idParam), validate('json', promotionStatusSchema), async (c) =>
    ok(c, await promotions(c).setStatus(c.req.valid('param').id, c.req.valid('json').status)),
  )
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
  /** Offline selling (Advanced POS): what the till keeps on the device, and the manager's review of synced sales. */
  .get('/sales/offline-snapshot', requires('sales.create'), requiresFeature('pos_advanced.offline'), async (c) => ok(c, await sales(c).offlineSnapshot()))
  .get('/sales/offline-review', requires('sales.offline_review'), async (c) => ok(c, await sales(c).offlineReview()))
  .post('/sales/offline-issues/:id/resolve', requires('sales.offline_review'), validate('param', idParam), validate('json', offlineIssueResolveSchema), async (c) =>
    ok(c, await sales(c).resolveOfflineIssue(c.req.valid('param').id, c.req.valid('json').note)),
  )
  .post('/sales/:id/offline-review', requires('sales.offline_review'), validate('param', idParam), validate('json', offlineReviewSchema), async (c) =>
    ok(c, await sales(c).markOfflineReviewed(c.req.valid('param').id, c.req.valid('json').note ?? null)),
  )
  .get('/sales/:id', requires('sales.view', 'sales.view_all'), validate('param', idParam), async (c) => ok(c, await sales(c).get(c.req.valid('param').id)))
  .get('/sales/:id/receipt', requires('sales.view', 'sales.view_all'), validate('param', idParam), async (c) => ok(c, await sales(c).receipt(c.req.valid('param').id)))
  .post('/sales/:id/void', requires('sales.void'), validate('param', idParam), validate('json', voidSaleSchema), async (c) =>
    ok(c, await sales(c).void(c.req.valid('param').id, c.req.valid('json').reason)),
  )
  .post('/sales/:id/refunds', requires('sales.refund'), validate('param', idParam), validate('json', refundSchema), async (c) =>
    created(c, await sales(c).refund(c.req.valid('param').id, c.req.valid('json'))),
  );
