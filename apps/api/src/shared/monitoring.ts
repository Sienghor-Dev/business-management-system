import * as Sentry from '@sentry/cloudflare';
import type { Context } from 'hono';
import { scrubBreadcrumb, scrubMonitoringEvent } from '@bms/shared';
import type { AppEnv, Env } from '../config/env';

/**
 * Error monitoring with Sentry (Phase 8, F-18).
 *
 * - Local development and tests run without credentials: no SENTRY_DSN → the SDK is not initialised
 *   and every call here is a no-op.
 * - Staging and production must have SENTRY_DSN (a Worker secret); the deploy gate refuses otherwise
 *   (scripts/verify-deployment.ts) and /health reports `monitoring: "missing"`.
 * - Every event passes through the shared scrubber: request bodies, cookies and auth headers are never
 *   sent; sensitive field names are redacted; the user is reduced to an opaque id. (This SDK
 *   version collects no default PII; the scrubber is the enforcement, not the SDK default.)
 */

/** Generic pass-through so one scrubber serves error events, transactions and breadcrumbs. */
const scrub = <E>(event: E): E => scrubMonitoringEvent(event as never) as E;
type SentryOptions = NonNullable<ReturnType<Parameters<typeof Sentry.withSentry<Env>>[0]>>;

export function sentryOptions(env: Env): SentryOptions | undefined {
  if (!env.SENTRY_DSN) return undefined;
  const rate = Number(env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1');
  return {
    dsn: env.SENTRY_DSN,
    environment: env.ENVIRONMENT,
    release: env.SENTRY_RELEASE ?? env.CF_VERSION_METADATA?.id,
    tracesSampleRate: Number.isFinite(rate) ? Math.min(Math.max(rate, 0), 1) : 0.1,
    beforeSend: scrub,
    beforeSendTransaction: scrub,
    beforeBreadcrumb: (b) => scrubBreadcrumb(b as never) as typeof b,
  };
}

export type MonitoringStatus = 'configured' | 'disabled' | 'missing';
/** Whether monitoring is set up as this environment requires. */
export function monitoringStatus(env: Env): MonitoringStatus {
  if (env.SENTRY_DSN) return 'configured';
  return env.ENVIRONMENT === 'staging' || env.ENVIRONMENT === 'production' ? 'missing' : 'disabled';
}

/** Indirection so tests can observe what would be reported. */
export const monitoring = {
  /** Report an unexpected server error with correlation tags (no request body, no user details). */
  captureServerError(c: Context<AppEnv>, err: unknown) {
    Sentry.withScope((scope) => {
      scope.setTag('request_id', c.get('requestId'));
      scope.setTag('route', c.req.routePath);
      scope.setTag('method', c.req.method);
      const tenant = c.get('tenant') as { organizationId?: string } | undefined;
      if (tenant?.organizationId) scope.setTag('organization_id', tenant.organizationId);
      const user = c.get('user');
      if (user) scope.setUser({ id: user.id });
      Sentry.captureException(err);
    });
  },
  /** Report a failed scheduled job (cron). */
  captureJobError(job: string, err: unknown, organizationId?: string) {
    Sentry.withScope((scope) => {
      scope.setTag('job', job);
      if (organizationId) scope.setTag('organization_id', organizationId);
      Sentry.captureException(err);
    });
  },
};

/** Thrown on purpose by the platform test endpoint to prove events arrive and are redacted. */
export class MonitoringTestError extends Error {
  constructor(readonly verificationId: string) {
    super(`Controlled monitoring test exception ${verificationId}`);
    this.name = 'MonitoringTestError';
  }
}
