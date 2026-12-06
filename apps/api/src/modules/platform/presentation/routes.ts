import { Hono } from 'hono';
import { z } from 'zod';
import { assignSubscriptionSchema, changeSubscriptionStatusSchema, featureOverrideSchema, moduleUpdateSchema, optionalText, planSchema, requiredText, uuid } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requirePlatformAdmin } from '../../../middleware/core';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { SubscriptionService } from '../../subscriptions/application/subscription-service';
import { PlatformService } from '../application/platform-service';
import { MonitoringTestError } from '../../../shared/monitoring';

const svc = (c: { get: (k: 'db') => AppEnv['Variables']['db'] } & { get: (k: 'user') => AppEnv['Variables']['user'] }) =>
  new PlatformService(c.get('db'), c.get('user')!.id);
const orgParam = z.object({ id: uuid });
const superAdmin = requirePlatformAdmin(['super_admin']);

export const platformRoutes = new Hono<AppEnv>()
  .use('*', requirePlatformAdmin())
  /**
   * Controlled exception for verifying error monitoring (Phase 8). Super admins only. The body is
   * echoed into the error's context on purpose so the deployment check can prove sensitive fields
   * (password, token, salary, …) arrive redacted in Sentry.
   */
  .post('/monitoring/test-error', superAdmin, validate('json', z.object({ verificationId: z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/) }).passthrough()), async (c) => {
    const body = c.req.valid('json');
    const err = new MonitoringTestError(body.verificationId);
    (err as Error & { context?: unknown }).context = body;
    throw err;
  })
  .get('/organizations', validate('query', z.object({ search: z.string().max(100).optional() })), async (c) => ok(c, await svc(c).listOrganizations(c.req.valid('query').search)))
  .get('/organizations/:id', validate('param', orgParam), async (c) => ok(c, await svc(c).getOrganization(c.req.valid('param').id)))
  .post('/organizations/:id/status', superAdmin, validate('param', orgParam), validate('json', z.object({ status: z.enum(['active', 'suspended']), reason: requiredText(300) })), async (c) => {
    const { status, reason } = c.req.valid('json');
    return ok(c, await svc(c).setOrganizationStatus(c.req.valid('param').id, status, reason));
  })
  .post('/organizations/:id/subscriptions', superAdmin, validate('param', orgParam), validate('json', assignSubscriptionSchema), async (c) =>
    created(c, await new SubscriptionService(c.get('db')).assignPlan(c.req.valid('param').id, c.req.valid('json'), { userId: c.get('user')!.id })),
  )
  .patch(
    '/organizations/:id/subscriptions/:subscriptionId',
    superAdmin,
    validate('param', z.object({ id: uuid, subscriptionId: uuid })),
    validate('json', changeSubscriptionStatusSchema),
    async (c) => {
      const p = c.req.valid('param');
      return ok(c, await new SubscriptionService(c.get('db')).changeStatus(p.id, p.subscriptionId, c.req.valid('json'), { userId: c.get('user')!.id }));
    },
  )
  .put('/organizations/:id/overrides', superAdmin, validate('param', orgParam), validate('json', featureOverrideSchema), async (c) => {
    await svc(c).setOverride(c.req.valid('param').id, c.req.valid('json'));
    return ok(c, { saved: true });
  })
  .delete('/organizations/:id/overrides/:overrideId', superAdmin, validate('param', z.object({ id: uuid, overrideId: uuid })), async (c) => {
    const p = c.req.valid('param');
    await svc(c).removeOverride(p.id, p.overrideId);
    return ok(c, { deleted: true });
  })
  .get('/plans', async (c) => ok(c, await svc(c).listPlans()))
  .post('/plans', superAdmin, validate('json', planSchema), async (c) => created(c, await svc(c).upsertPlan(c.req.valid('json'))))
  .put('/plans/:code', superAdmin, validate('param', z.object({ code: z.string().max(40) })), validate('json', planSchema), async (c) =>
    ok(c, await svc(c).upsertPlan(c.req.valid('json'), c.req.valid('param').code)),
  )
  .get('/modules', async (c) => ok(c, await svc(c).listModules()))
  .patch('/modules/:code', superAdmin, validate('param', z.object({ code: z.string().max(40) })), validate('json', moduleUpdateSchema), async (c) =>
    ok(c, await svc(c).updateModule(c.req.valid('param').code, c.req.valid('json'))),
  )
  .get('/requests', async (c) => ok(c, await svc(c).listRequests()))
  /** One-step approval: activates the requested plan and closes the request. */
  .post('/requests/:id/approve', superAdmin, validate('param', orgParam), validate('json', z.object({ periodMonths: z.number().int().min(1).max(60).default(1), note: optionalText(500) })), async (c) =>
    ok(c, await svc(c).approveRequest(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/requests/:id/resolve', superAdmin, validate('param', orgParam), validate('json', z.object({ status: z.enum(['fulfilled', 'rejected']) })), async (c) =>
    ok(c, await svc(c).resolveRequest(c.req.valid('param').id, c.req.valid('json').status)),
  );
