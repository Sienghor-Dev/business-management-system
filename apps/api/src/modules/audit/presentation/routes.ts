import { Hono } from 'hono';
import { z } from 'zod';
import { isoDate, paginationQuery } from '@bms/contracts';
import { addDays, startOfBusinessDay } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires } from '../../../middleware/tenant';
import { offsetOf, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { AuditLogRepository } from '../infrastructure/audit-log-repository';

const query = paginationQuery.extend({
  entityType: z.string().max(60).optional(),
  actorUserId: z.string().max(60).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const auditRoutes = new Hono<AppEnv>().get('/audit-logs', requires('audit.view'), validate('query', query), async (c) => {
  const q = c.req.valid('query');
  const t = c.get('tenant');
  const tz = t.organization.timezone;
  const { rows, total } = await new AuditLogRepository(c.get('db'), t.organizationId).list({
    entityType: q.entityType, actorUserId: q.actorUserId, search: q.search,
    since: q.from ? startOfBusinessDay(q.from, tz) : undefined,
    before: q.to ? startOfBusinessDay(addDays(q.to, 1), tz) : undefined,
    limit: q.pageSize, offset: offsetOf(q.page, q.pageSize),
  });
  return paginated(c, rows, pageMeta(q.page, q.pageSize, total));
});
