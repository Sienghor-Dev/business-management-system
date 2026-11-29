import { Hono } from 'hono';
import { z } from 'zod';
import { billPaymentSchema, expenseCategorySchema, expenseDecisionSchema, expenseListQuery, expenseSchema, recurringExpenseSchema, requiredText, uuid } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { ExpenseService } from '../application/expense-service';

const idParam = z.object({ id: uuid });
const svc = (c: Parameters<typeof scopeOf>[0]) => new ExpenseService(scopeOf(c));

export const expenseRoutes = new Hono<AppEnv>()
  .get('/finance/expense-categories', requires('expenses.view', 'expenses.manage'), async (c) => ok(c, await svc(c).categories()))
  .post('/finance/expense-categories', requires('accounts.manage', 'expenses.approve'), validate('json', expenseCategorySchema), async (c) => created(c, await svc(c).saveCategory(c.req.valid('json'))))
  .patch('/finance/expense-categories/:id', requires('accounts.manage', 'expenses.approve'), validate('param', idParam), validate('json', expenseCategorySchema), async (c) => ok(c, await svc(c).saveCategory(c.req.valid('json'), c.req.valid('param').id)))
  .get('/finance/expenses', requires('expenses.view'), validate('query', expenseListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await svc(c).list(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .post('/finance/expenses', requires('expenses.manage'), validate('json', expenseSchema), async (c) => created(c, await svc(c).create(c.req.valid('json'))))
  .get('/finance/expenses/:id', requires('expenses.view'), validate('param', idParam), async (c) => ok(c, await svc(c).get(c.req.valid('param').id)))
  .put('/finance/expenses/:id', requires('expenses.manage'), validate('param', idParam), validate('json', expenseSchema), async (c) => ok(c, await svc(c).update(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/expenses/:id/decision', requires('expenses.approve'), validate('param', idParam), validate('json', expenseDecisionSchema), async (c) => {
    const b = c.req.valid('json');
    return ok(c, await svc(c).decide(c.req.valid('param').id, b.decision, b.reason));
  })
  .post('/finance/expenses/:id/payments', requires('expenses.pay'), validate('param', idParam), validate('json', billPaymentSchema), async (c) => ok(c, await svc(c).pay(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/expenses/:id/void', requires('expenses.approve'), validate('param', idParam), validate('json', z.object({ reason: requiredText(300) })), async (c) => ok(c, await svc(c).void(c.req.valid('param').id, c.req.valid('json').reason)))
  .get('/finance/recurring-expenses', requires('expenses.view'), async (c) => ok(c, await svc(c).listRecurring()))
  .post('/finance/recurring-expenses', requires('expenses.manage'), validate('json', recurringExpenseSchema), async (c) => created(c, await svc(c).saveRecurring(c.req.valid('json'))))
  .put('/finance/recurring-expenses/:id', requires('expenses.manage'), validate('param', idParam), validate('json', recurringExpenseSchema), async (c) => ok(c, await svc(c).saveRecurring(c.req.valid('json'), c.req.valid('param').id)))
  .post('/finance/recurring-expenses/generate', requires('expenses.manage'), async (c) => ok(c, await svc(c).generateDue()));
