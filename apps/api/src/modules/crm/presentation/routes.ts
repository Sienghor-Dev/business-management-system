import { Hono } from 'hono';
import { z } from 'zod';
import { customerImportSchema, customerListQuery, customerSchema, loyaltyAdjustmentSchema, loyaltySettingsSchema, paginationQuery, patchSchema, uuid } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { CrmCustomerService } from '../application/customer-service';
import { LoyaltyService } from '../application/loyalty-service';

const idParam = z.object({ id: uuid });
const customers = (c: Parameters<typeof scopeOf>[0]) => new CrmCustomerService(scopeOf(c));
const loyalty = (c: Parameters<typeof scopeOf>[0]) => new LoyaltyService(scopeOf(c));

/** Customer profiles (Free plan) and loyalty points (CRM & Loyalty add-on). Credit stays under /finance/customers. */
export const crmRoutes = new Hono<AppEnv>()
  .get('/customers', requires('customers.view'), validate('query', customerListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await customers(c).list(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .get('/customers/tags', requires('customers.view'), async (c) => ok(c, await customers(c).tags()))
  .get('/customers/export', requires('customers.view'), async (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="customers.csv"');
    return c.body(await customers(c).exportCsv());
  })
  .post('/customers/import', requires('customers.manage'), validate('json', customerImportSchema), async (c) => {
    const { csv, dryRun } = c.req.valid('json');
    return ok(c, await customers(c).importCsv(csv, { dryRun }));
  })
  .post('/customers', requires('customers.create', 'customers.manage'), validate('json', customerSchema), async (c) => created(c, await customers(c).create(c.req.valid('json'))))
  .get('/customers/:id', requires('customers.view'), validate('param', idParam), async (c) => ok(c, await customers(c).profile(c.req.valid('param').id)))
  .patch('/customers/:id', requires('customers.manage'), validate('param', idParam), validate('json', patchSchema(customerSchema)), async (c) =>
    ok(c, await customers(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/customers/:id/loyalty', requires('customers.view'), requiresFeature('crm.loyalty'), validate('param', idParam), validate('query', paginationQuery.pick({ page: true, pageSize: true })), async (c) => {
    const q = c.req.valid('query');
    const r = await loyalty(c).history(c.req.valid('param').id, q.page, q.pageSize);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .post('/customers/:id/loyalty/adjustments', requires('loyalty.manage'), validate('param', idParam), validate('json', loyaltyAdjustmentSchema), async (c) =>
    created(c, await loyalty(c).adjust(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/loyalty/settings', requires('loyalty.manage'), async (c) => ok(c, await loyalty(c).settings()))
  .put('/loyalty/settings', requires('loyalty.manage'), validate('json', loyaltySettingsSchema), async (c) => ok(c, await loyalty(c).saveSettings(c.req.valid('json'))));
