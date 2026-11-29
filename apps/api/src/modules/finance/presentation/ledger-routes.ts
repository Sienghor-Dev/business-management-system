import { Hono } from 'hono';
import { z } from 'zod';
import { accountSchema, journalListQuery, ledgerQuery, manualJournalSchema, mappingUpdateSchema, periodRangeQuery, reverseJournalSchema, updateAccountSchema, uuid } from '@bms/contracts';
import { addDays, toBusinessDate } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { AccountService } from '../application/account-service';
import { JournalService } from '../application/journal-service';
import { respondPdf } from '../../../shared/pdf/respond';
import { trialBalancePdf } from './report-pdf';
import { LedgerQueries } from '../infrastructure/ledger-queries';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const today = (c: C) => toBusinessDate(new Date(), c.get('tenant').organization.timezone);

export const ledgerRoutes = new Hono<AppEnv>()
  .get('/finance/accounts', requires('accounts.view'), validate('query', z.object({ asOf: z.string().optional() })), async (c) => ok(c, await new AccountService(scopeOf(c)).list(c.req.valid('query').asOf)))
  .post('/finance/accounts', requires('accounts.manage'), validate('json', accountSchema), async (c) => created(c, await new AccountService(scopeOf(c)).create(c.req.valid('json'))))
  .patch('/finance/accounts/:id', requires('accounts.manage'), validate('param', idParam), validate('json', updateAccountSchema), async (c) =>
    ok(c, await new AccountService(scopeOf(c)).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/finance/account-mappings', requires('accounts.view'), async (c) => ok(c, await new AccountService(scopeOf(c)).mappings()))
  .put('/finance/account-mappings', requires('accounts.manage'), validate('json', mappingUpdateSchema), async (c) => ok(c, await new AccountService(scopeOf(c)).updateMappings(c.req.valid('json').mappings)))
  .get('/finance/journals', requires('accounts.view'), validate('query', journalListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await new JournalService(scopeOf(c)).list(q);
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .get('/finance/journals/:id', requires('accounts.view'), validate('param', idParam), async (c) => ok(c, await new JournalService(scopeOf(c)).get(c.req.valid('param').id)))
  .post('/finance/journals', requires('journals.manage'), validate('json', manualJournalSchema), async (c) => created(c, await new JournalService(scopeOf(c)).createManual(c.req.valid('json'))))
  .post('/finance/journals/:id/reverse', requires('journals.post'), validate('param', idParam), validate('json', reverseJournalSchema), async (c) => {
    const b = c.req.valid('json');
    return created(c, await new JournalService(scopeOf(c)).reverse(c.req.valid('param').id, b.reason, b.date));
  })
  .get('/finance/trial-balance', requires('accounts.view', 'finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const data = await new LedgerQueries(scopeOf(c)).trialBalance(q.from ?? `${to.slice(0, 4)}-01-01`, to);
    return q.format === 'pdf' ? respondPdf(c, `trial-balance-${to}`, await trialBalancePdf(scopeOf(c), data)) : ok(c, data);
  })
  .get('/finance/ledger', requires('accounts.view'), validate('query', ledgerQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    return ok(c, await new LedgerQueries(scopeOf(c)).generalLedger(q.accountId, q.from ?? addDays(to, -30), to));
  });
