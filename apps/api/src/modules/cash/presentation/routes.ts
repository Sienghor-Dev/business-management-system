import { Hono } from 'hono';
import { z } from 'zod';
import { approveSessionSchema, cashAccountSchema, cashTransactionSchema, closeSessionSchema, isoDate, openSessionSchema, reconcileLinesSchema, reconciliationSchema, sessionMovementSchema, uuid, patchSchema } from '@bms/contracts';
import { addDays, toBusinessDate } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { CashService } from '../application/cash-service';
import { CashSessionService } from '../application/cash-session-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const cash = (c: C) => new CashService(scopeOf(c));
const sessions = (c: C) => new CashSessionService(scopeOf(c));

export const cashRoutes = new Hono<AppEnv>()
  .get('/finance/cash-accounts', requires('cash.view', 'cash.manage', 'purchases.pay', 'expenses.pay', 'cash_sessions.operate'), async (c) => ok(c, await cash(c).list()))
  .post('/finance/cash-accounts', requires('cash.manage'), validate('json', cashAccountSchema), async (c) => created(c, await cash(c).create(c.req.valid('json'))))
  .patch('/finance/cash-accounts/:id', requires('cash.manage'), validate('param', idParam), validate('json', patchSchema(cashAccountSchema.pick({ name: true, bankName: true, accountNumber: true, active: true }))), async (c) =>
    ok(c, await cash(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/finance/cash-accounts/:id/transactions', requires('cash.view'), validate('param', idParam), validate('query', z.object({ from: isoDate.optional(), to: isoDate.optional() })), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? toBusinessDate(new Date(), c.get('tenant').organization.timezone);
    return ok(c, await cash(c).transactions(c.req.valid('param').id, q.from ?? addDays(to, -90), to));
  })
  .post('/finance/cash-transactions', requires('cash.manage'), validate('json', cashTransactionSchema), async (c) => created(c, await cash(c).record(c.req.valid('json'))))
  .get('/finance/cash-accounts/:id/reconciliations', requires('cash.reconcile', 'cash.view'), validate('param', idParam), async (c) => ok(c, await cash(c).listReconciliations(c.req.valid('param').id)))
  .post('/finance/reconciliations', requires('cash.reconcile'), validate('json', reconciliationSchema), async (c) => created(c, await cash(c).startReconciliation(c.req.valid('json'))))
  .get('/finance/reconciliations/:id', requires('cash.reconcile'), validate('param', idParam), async (c) => ok(c, await cash(c).reconciliation(c.req.valid('param').id)))
  .put('/finance/reconciliations/:id/lines', requires('cash.reconcile'), validate('param', idParam), validate('json', reconcileLinesSchema), async (c) => {
    const b = c.req.valid('json');
    return ok(c, await cash(c).markLines(c.req.valid('param').id, b.journalLineIds, b.cleared));
  })
  .post('/finance/reconciliations/:id/complete', requires('cash.reconcile'), validate('param', idParam), async (c) => ok(c, await cash(c).completeReconciliation(c.req.valid('param').id)))
  .get('/finance/cash-sessions', requires('cash_sessions.operate', 'cash_sessions.approve'), async (c) => ok(c, await sessions(c).list()))
  .get('/finance/cash-sessions/current', requires('cash_sessions.operate'), async (c) => ok(c, await sessions(c).current()))
  .post('/finance/cash-sessions', requires('cash_sessions.operate'), validate('json', openSessionSchema), async (c) => created(c, await sessions(c).open(c.req.valid('json'))))
  .get('/finance/cash-sessions/:id', requires('cash_sessions.operate', 'cash_sessions.approve'), validate('param', idParam), async (c) => ok(c, await sessions(c).get(c.req.valid('param').id)))
  .post('/finance/cash-sessions/:id/movements', requires('cash_sessions.operate'), validate('param', idParam), validate('json', sessionMovementSchema), async (c) => ok(c, await sessions(c).movement(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/cash-sessions/:id/close', requires('cash_sessions.operate', 'cash_sessions.approve'), validate('param', idParam), validate('json', closeSessionSchema), async (c) => ok(c, await sessions(c).close(c.req.valid('param').id, c.req.valid('json'))))
  .post('/finance/cash-sessions/:id/approve', requires('cash_sessions.approve'), validate('param', idParam), validate('json', approveSessionSchema), async (c) => ok(c, await sessions(c).approve(c.req.valid('param').id, c.req.valid('json').note)));
