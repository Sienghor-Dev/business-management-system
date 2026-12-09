import { Hono } from 'hono';
import { z } from 'zod';
import { cancelledOrderListQuery, completeSaleSchema, diningTableBulkSchema, diningTableLayoutSchema, openOrderMergeSchema, drawerOpenSchema, kitchenClaimSchema, kitchenDisplayQuery, kitchenStationSchema, kitchenTicketListQuery, diningTableSchema, offlineIssueResolveSchema, openOrderCancelSchema, openOrderCreateSchema, openOrderLinesSchema, openOrderListQuery, openOrderMoveSchema, offlineReviewSchema, promotionSchema, promotionStatusSchema, quoteSaleSchema, refundSchema, saleListQuery, uuid, voidSaleSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { SaleQueries } from '../infrastructure/sale-queries';
import { SaleService } from '../application/sale-service';
import { PromotionService } from '../application/promotion-service';
import { OpenOrderService, TableService } from '../application/open-order-service';
import { HardwareService } from '../application/hardware-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const sales = (c: C) => new SaleService(scopeOf(c));

const promotions = (c: C) => new PromotionService(scopeOf(c));
const tablesOf = (c: C) => new TableService(scopeOf(c));
const bills = (c: C) => new OpenOrderService(scopeOf(c));
/** Tables and open bills (Advanced POS). Paying, listing and cancelling bills stay open after the add-on lapses. */
const tablesOn = requiresFeature('pos_advanced.tables');
const hardware = (c: C) => new HardwareService(scopeOf(c));
/** Printers and cash drawer (Advanced POS). */
const hardwareOn = requiresFeature('pos_advanced.hardware');

export const salesRoutes = new Hono<AppEnv>()
  .get('/tables', requires('sales.create', 'tables.manage'), tablesOn, validate('query', openOrderListQuery), async (c) => ok(c, await tablesOf(c).list(c.req.valid('query').locationId)))
  .post('/tables', requires('tables.manage'), validate('json', diningTableSchema), async (c) => created(c, await tablesOf(c).create(c.req.valid('json'))))
  .put('/tables/layout', requires('tables.manage'), validate('json', diningTableLayoutSchema), async (c) => ok(c, await tablesOf(c).layout(c.req.valid('json'))))
  .post('/tables/bulk', requires('tables.manage'), validate('json', diningTableBulkSchema), async (c) => created(c, await tablesOf(c).bulk(c.req.valid('json'))))
  .put('/tables/:id', requires('tables.manage'), validate('param', idParam), validate('json', diningTableSchema), async (c) => ok(c, await tablesOf(c).update(c.req.valid('param').id, c.req.valid('json'))))
  .delete('/tables/:id', requires('tables.manage'), validate('param', idParam), async (c) => ok(c, await tablesOf(c).remove(c.req.valid('param').id)))
  .get('/open-orders', requires('sales.create'), validate('query', openOrderListQuery), async (c) => ok(c, await bills(c).list(c.req.valid('query').locationId)))
  .get('/open-orders/cancelled', requires('tables.manage'), validate('query', cancelledOrderListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await bills(c).cancelled(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .get('/open-orders/:id', requires('sales.create', 'tables.manage'), validate('param', idParam), async (c) => ok(c, await bills(c).get(c.req.valid('param').id)))
  .post('/open-orders', requires('sales.create'), tablesOn, validate('json', openOrderCreateSchema), async (c) => created(c, await bills(c).create(c.req.valid('json'))))
  .put('/open-orders/:id/lines', requires('sales.create'), tablesOn, validate('param', idParam), validate('json', openOrderLinesSchema), async (c) =>
    ok(c, await bills(c).saveLines(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/open-orders/:id/move', requires('sales.create'), tablesOn, validate('param', idParam), validate('json', openOrderMoveSchema), async (c) =>
    ok(c, await bills(c).move(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/open-orders/:id/send', requires('sales.create'), hardwareOn, validate('param', idParam), async (c) => ok(c, await bills(c).send(c.req.valid('param').id)))
  .get('/kitchen-stations', requires('sales.create', 'printers.manage', 'kitchen.display'), hardwareOn, async (c) => ok(c, await hardware(c).stations()))
  .post('/kitchen-stations', requires('printers.manage'), validate('json', kitchenStationSchema), async (c) => created(c, await hardware(c).createStation(c.req.valid('json'))))
  .put('/kitchen-stations/:id', requires('printers.manage'), validate('param', idParam), validate('json', kitchenStationSchema), async (c) =>
    ok(c, await hardware(c).updateStation(c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/kitchen-stations/:id', requires('printers.manage'), validate('param', idParam), async (c) => ok(c, await hardware(c).removeStation(c.req.valid('param').id)))
  .get('/kitchen-tickets', requires('sales.create'), hardwareOn, validate('query', kitchenTicketListQuery), async (c) => ok(c, await hardware(c).listTickets(c.req.valid('query'))))
  .post('/kitchen-tickets/claim', requires('sales.create'), hardwareOn, validate('json', kitchenClaimSchema), async (c) => ok(c, await hardware(c).claim(c.req.valid('json'))))
  .post('/kitchen-tickets/:id/reprint', requires('sales.create', 'kitchen.display'), hardwareOn, validate('param', idParam), async (c) => ok(c, await hardware(c).reprint(c.req.valid('param').id)))
  .get('/kitchen-screen', requires('kitchen.display'), hardwareOn, validate('query', kitchenDisplayQuery), async (c) => ok(c, await hardware(c).screen(c.req.valid('query'))))
  .post('/kitchen-tickets/:id/bump', requires('kitchen.display'), hardwareOn, validate('param', idParam), async (c) => ok(c, await hardware(c).bump(c.req.valid('param').id)))
  .post('/cash-drawer/open', requires('drawer.open'), validate('json', drawerOpenSchema), async (c) => ok(c, await hardware(c).openDrawer(c.req.valid('json').reason)))
  .post('/open-orders/:id/merge', requires('sales.create'), tablesOn, validate('param', idParam), validate('json', openOrderMergeSchema), async (c) =>
    ok(c, await bills(c).merge(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/open-orders/:id/cancel', requires('sales.create'), validate('param', idParam), validate('json', openOrderCancelSchema), async (c) =>
    ok(c, await bills(c).cancel(c.req.valid('param').id, c.req.valid('json'))),
  )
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
  .post('/sales/:id/telegram-receipt', requires('sales.view', 'sales.view_all'), requiresFeature('crm.messaging'), validate('param', idParam), async (c) =>
    ok(c, await sales(c).telegramReceipt(c.req.valid('param').id, { telegram: c.get('telegram'), serverSecret: c.env.BETTER_AUTH_SECRET, appUrl: c.env.APP_URL })),
  )
  .post('/sales/:id/void', requires('sales.void'), validate('param', idParam), validate('json', voidSaleSchema), async (c) =>
    ok(c, await sales(c).void(c.req.valid('param').id, c.req.valid('json').reason, { at: c.req.valid('json').offline?.at })),
  )
  .post('/sales/:id/refunds', requires('sales.refund'), validate('param', idParam), validate('json', refundSchema), async (c) =>
    created(c, await sales(c).refund(c.req.valid('param').id, c.req.valid('json'), c.req.header('idempotency-key')?.slice(0, 100) ?? null)),
  );
