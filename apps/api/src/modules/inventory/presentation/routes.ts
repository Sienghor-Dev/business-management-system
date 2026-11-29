import { Hono } from 'hono';
import { z } from 'zod';
import { createStockCountSchema, movementListQuery, recordCountSchema, stockOperationSchema, transferSchema, uuid } from '@bms/contracts';
import { NotFoundError } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { InventoryQueries } from '../infrastructure/inventory-queries';
import { StockCountService } from '../application/stock-count-service';
import { StockOperationService } from '../application/stock-operation-service';
import { TransferService } from '../application/transfer-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];

export const inventoryRoutes = new Hono<AppEnv>()
  .get('/stock/summary', requires('stock.view'), async (c: C) => ok(c, await new InventoryQueries(scopeOf(c)).summary()))
  .get('/stock/movements', requires('stock.view'), validate('query', movementListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await new InventoryQueries(scopeOf(c)).movements(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .post('/stock/operations', requires('stock.receive', 'stock.issue', 'stock.adjust'), validate('json', stockOperationSchema), async (c) =>
    created(c, await new StockOperationService(scopeOf(c)).post(c.req.valid('json'))),
  )
  .get('/stock/operations/:id', requires('stock.view'), validate('param', idParam), async (c) => {
    const op = await new StockOperationService(scopeOf(c)).get(c.req.valid('param').id);
    if (!op) throw new NotFoundError('Stock operation');
    return ok(c, op);
  })
  .get('/stock/counts', requires('stock.count', 'stock.count.approve'), async (c) => ok(c, await new StockCountService(scopeOf(c)).list()))
  .post('/stock/counts', requires('stock.count'), validate('json', createStockCountSchema), async (c) => created(c, await new StockCountService(scopeOf(c)).create(c.req.valid('json'))))
  .get('/stock/counts/:id', requires('stock.count', 'stock.count.approve'), validate('param', idParam), async (c) => ok(c, await new StockCountService(scopeOf(c)).get(c.req.valid('param').id)))
  .put('/stock/counts/:id/lines', requires('stock.count'), validate('param', idParam), validate('json', recordCountSchema), async (c) =>
    ok(c, await new StockCountService(scopeOf(c)).record(c.req.valid('param').id, c.req.valid('json').lines)),
  )
  .post('/stock/counts/:id/complete', requires('stock.count.approve'), validate('param', idParam), async (c) => ok(c, await new StockCountService(scopeOf(c)).complete(c.req.valid('param').id)))
  .post('/stock/counts/:id/cancel', requires('stock.count.approve'), validate('param', idParam), async (c) => ok(c, await new StockCountService(scopeOf(c)).cancel(c.req.valid('param').id)))
  .get('/stock/transfers', requires('stock.transfer', 'stock.view'), async (c) => ok(c, await new TransferService(scopeOf(c)).list()))
  .post('/stock/transfers', requires('stock.transfer'), validate('json', transferSchema), async (c) => created(c, await new TransferService(scopeOf(c)).transfer(c.req.valid('json'))));
