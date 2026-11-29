import { Hono } from 'hono';
import { subscriptionRequestSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { SubscriptionSelfService } from '../application/self-service';

const svc = (c: Parameters<typeof scopeOf>[0]) => new SubscriptionSelfService(scopeOf(c));

export const subscriptionRoutes = new Hono<AppEnv>()
  .get('/subscription', requires('subscription.view', 'subscription.manage'), async (c) => ok(c, await svc(c).overview()))
  /** Self-service trial of an add-on (once per plan). */
  .post('/subscription/trials', requires('subscription.manage'), validate('json', subscriptionRequestSchema), async (c) => created(c, await svc(c).startTrial(c.req.valid('json').planCode)))
  /** Ask the platform to activate a paid plan (manual billing until a provider is integrated). */
  .post('/subscription/requests', requires('subscription.manage'), validate('json', subscriptionRequestSchema), async (c) => created(c, await svc(c).requestActivation(c.req.valid('json'))));
