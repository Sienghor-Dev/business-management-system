import { Hono } from 'hono';
import { z } from 'zod';
import { customerPaymentSchema, customerSchema, paginationQuery, uuid, patchSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { CustomerService } from '../application/customer-service';
import { CrmCustomerService } from '../../crm/application/customer-service';

const idParam = z.object({ id: uuid });
const svc = (c: Parameters<typeof scopeOf>[0]) => new CustomerService(scopeOf(c));

/**
 * Customers as Finance sees them: balances owed, credit-sale statements and payments received. The
 * customer records themselves belong to CRM (/customers); creating and editing here uses the same rules.
 */
export const receivableRoutes = new Hono<AppEnv>()
  .use('/finance/customers', requiresFeature('finance.receivables'))
  .use('/finance/customers/*', requiresFeature('finance.receivables'))
  .use('/finance/customer-payments', requiresFeature('finance.receivables'))
  .get('/finance/customers', requires('customers.view'), validate('query', paginationQuery.pick({ search: true })), async (c) => ok(c, await svc(c).list(c.req.valid('query').search)))
  .post('/finance/customers', requires('customers.manage'), validate('json', customerSchema), async (c) => created(c, await new CrmCustomerService(scopeOf(c)).create(c.req.valid('json'))))
  .get('/finance/customers/:id', requires('customers.view'), validate('param', idParam), async (c) => ok(c, await svc(c).statement(c.req.valid('param').id)))
  .patch('/finance/customers/:id', requires('customers.manage'), validate('param', idParam), validate('json', patchSchema(customerSchema)), async (c) => ok(c, await new CrmCustomerService(scopeOf(c)).update(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/customer-payments', requires('customers.manage'), validate('json', customerPaymentSchema), async (c) => created(c, await svc(c).receivePayment(c.req.valid('json'))));
