import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { buildDashboard } from '../infrastructure/dashboard-queries';
import { NotificationService } from '../application/notification-service';

const notifications = (c: Parameters<typeof scopeOf>[0]) => new NotificationService(scopeOf(c));

export const dashboardRoutes = new Hono<AppEnv>()
  .get('/dashboard', requires('dashboard.view'), async (c) => ok(c, await buildDashboard(scopeOf(c))))
  .get('/notifications', async (c) => {
    const { rows, unread } = await notifications(c).list();
    return ok(c, rows, { unread });
  })
  .post('/notifications/:id/read', validate('param', z.object({ id: z.uuid() })), async (c) => {
    await notifications(c).markRead(c.req.valid('param').id);
    return ok(c, { read: true });
  })
  .post('/notifications/read-all', async (c) => {
    await notifications(c).markAllRead();
    return ok(c, { read: true });
  });
