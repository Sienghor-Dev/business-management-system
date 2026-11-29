import { Hono } from 'hono';
import { z } from 'zod';
import { billPaymentSchema, paginationQuery, postPurchaseSchema, purchaseListQuery, purchaseReturnSchema, purchaseSchema, receivePurchaseSchema, supplierSchema, uuid, patchSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { PurchaseService } from '../application/purchase-service';
import { SupplierService } from '../application/supplier-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const purchases = (c: C) => new PurchaseService(scopeOf(c));
const suppliers = (c: C) => new SupplierService(scopeOf(c));

export const purchasingRoutes = new Hono<AppEnv>()
  .get('/finance/suppliers', requires('suppliers.view'), validate('query', paginationQuery.pick({ search: true })), async (c) => ok(c, await suppliers(c).list(c.req.valid('query').search)))
  .post('/finance/suppliers', requires('suppliers.manage'), validate('json', supplierSchema), async (c) => created(c, await suppliers(c).create(c.req.valid('json'))))
  .get('/finance/suppliers/:id', requires('suppliers.view'), validate('param', idParam), async (c) => ok(c, await suppliers(c).get(c.req.valid('param').id)))
  .patch('/finance/suppliers/:id', requires('suppliers.manage'), validate('param', idParam), validate('json', patchSchema(supplierSchema)), async (c) => ok(c, await suppliers(c).update(c.req.valid('param').id, c.req.valid('json'))))
  .get('/finance/purchases', requires('purchases.view'), validate('query', purchaseListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await purchases(c).list(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .post('/finance/purchases', requires('purchases.manage'), validate('json', purchaseSchema), async (c) => created(c, await purchases(c).create(c.req.valid('json'))))
  .get('/finance/purchases/:id', requires('purchases.view'), validate('param', idParam), async (c) => ok(c, await purchases(c).get(c.req.valid('param').id)))
  .put('/finance/purchases/:id', requires('purchases.manage'), validate('param', idParam), validate('json', purchaseSchema), async (c) => ok(c, await purchases(c).update(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/purchases/:id/post', requires('purchases.manage'), validate('param', idParam), validate('json', postPurchaseSchema), async (c) => ok(c, await purchases(c).post(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/purchases/:id/receive', requires('purchases.manage'), validate('param', idParam), validate('json', receivePurchaseSchema), async (c) => ok(c, await purchases(c).receive(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/purchases/:id/returns', requires('purchases.manage'), validate('param', idParam), validate('json', purchaseReturnSchema), async (c) => ok(c, await purchases(c).return(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/purchases/:id/payments', requires('purchases.pay'), validate('param', idParam), validate('json', billPaymentSchema), async (c) => ok(c, await purchases(c).pay(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/purchases/:id/cancel', requires('purchases.manage'), validate('param', idParam), async (c) => ok(c, await purchases(c).cancel(c.req.valid('param').id)))
  .get('/finance/products/:id/purchase-history', requires('costing.view'), validate('param', idParam), async (c) => ok(c, await purchases(c).priceHistory(c.req.valid('param').id)));
