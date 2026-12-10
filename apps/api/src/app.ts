import { Hono } from 'hono';
import type { AppEnv } from './config/env';
import { database, originCheck, rateLimit, requestId, requireUser, securityHeaders, session, type AppDependencies } from './middleware/core';
import { tenant } from './middleware/tenant';
import { errorResponse } from './shared/errors';
import { createBusinessOnboarding, registerModuleIntegrations } from './modules/integrations';
import { createIdentityRoutes } from './modules/identity/presentation/routes';
import { tenancyRoutes } from './modules/tenancy/presentation/routes';
import { accessControlRoutes } from './modules/access-control/presentation/routes';
import { subscriptionRoutes } from './modules/subscriptions/presentation/routes';
import { platformRoutes } from './modules/platform/presentation/routes';
import { auditRoutes } from './modules/audit/presentation/routes';
import { businessRoutes } from './modules/routes';
import { generateOpenApi } from './shared/openapi';
import { monitoringStatus } from './shared/monitoring';
import { telegramWebhook } from './modules/crm/presentation/telegram-webhook';

export function createApp(deps: AppDependencies = {}) {
  registerModuleIntegrations();
  const app = new Hono<AppEnv>();
  app.onError((err, c) => errorResponse(c, err));
  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }, 404));

  // Public, generated from the live route table + shared Zod contracts (cached per isolate).
  // Registered before the API so tenant/auth middleware never intercepts it.
  let spec: ReturnType<typeof generateOpenApi> | null = null;
  app.get('/api/v1/openapi.json', (c) => c.json((spec ??= generateOpenApi(app.routes as never))));

  const api = new Hono<AppEnv>();
  api.use('*', requestId(), securityHeaders(), originCheck(), database(deps), session());
  api.get('/health', (c) => c.json({ data: { status: 'ok', environment: c.env.ENVIRONMENT, release: c.env.SENTRY_RELEASE ?? null, monitoring: monitoringStatus(c.env) } }));

  // Better Auth endpoints (sign-in, sign-out, session) — rate limited per IP.
  api.use('/auth/*', rateLimit('auth'));
  api.on(['GET', 'POST'], '/auth/*', (c) => c.get('auth').handler(c.req.raw));

  // Telegram calls this for each business's bot: public, checked with the bot's secret (CRM messages).
  api.route('/', telegramWebhook);
  api.route('/', createIdentityRoutes(createBusinessOnboarding()));
  api.use('/platform/*', requireUser(), rateLimit('api'));
  api.route('/platform', platformRoutes);

  // Tenant-scoped business API: authentication → tenant membership → per-route permission + entitlement guards.
  const business = new Hono<AppEnv>();
  business.use('*', requireUser(), rateLimit('api'), tenant());
  business.route('/', tenancyRoutes);
  business.route('/', accessControlRoutes);
  business.route('/', subscriptionRoutes);
  business.route('/', auditRoutes);
  business.route('/', businessRoutes);
  api.route('/', business);

  app.route('/api/v1', api);

  return app;
}
