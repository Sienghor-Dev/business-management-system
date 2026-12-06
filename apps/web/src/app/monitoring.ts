import * as Sentry from '@sentry/vue';
import type { App } from 'vue';
import type { Router } from 'vue-router';
import { scrubBreadcrumb, scrubMonitoringEvent } from '@bms/shared';

/**
 * Frontend error monitoring with Sentry (Phase 8, F-18).
 *
 * Configured at build time: VITE_SENTRY_DSN, VITE_ENVIRONMENT, VITE_SENTRY_RELEASE (the same git SHA
 * as the Worker's SENTRY_RELEASE, so frontend and backend events share a release). Without a DSN —
 * local development — nothing is initialised. Events pass the shared scrubber; the route is reported
 * as its pattern (e.g. /sales/:id), never the full path or query string.
 */
export interface MonitoringEnv {
  VITE_SENTRY_DSN?: string;
  VITE_ENVIRONMENT?: string;
  VITE_SENTRY_RELEASE?: string;
  VITE_SENTRY_TRACES_SAMPLE_RATE?: string;
  MODE: string;
}

const scrub = <E>(event: E): E => scrubMonitoringEvent(event as never) as E;

export function monitoringOptions(env: MonitoringEnv) {
  if (!env.VITE_SENTRY_DSN) return null;
  const rate = Number(env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? '0.1');
  return {
    dsn: env.VITE_SENTRY_DSN,
    environment: env.VITE_ENVIRONMENT ?? env.MODE,
    release: env.VITE_SENTRY_RELEASE,
    tracesSampleRate: Number.isFinite(rate) ? Math.min(Math.max(rate, 0), 1) : 0.1,
    // Trace headers only to our own API, so frontend and Worker spans join one trace.
    tracePropagationTargets: [/^\/api\//],
    beforeSend: scrub,
    beforeSendTransaction: scrub,
    beforeBreadcrumb: <B>(b: B) => scrubBreadcrumb(b as never) as B,
  };
}

/** Route pattern for an event: '/sales/:id' rather than '/sales/1f2e…?customer=…'. */
export const routePattern = (route: { matched: { path: string }[]; name?: unknown }) => route.matched.at(-1)?.path ?? String(route.name ?? 'unknown');

export function initMonitoring(app: App, router: Router, env: MonitoringEnv = import.meta.env as unknown as MonitoringEnv): boolean {
  const options = monitoringOptions(env);
  if (!options) return false;
  Sentry.init({ app, ...options, integrations: [Sentry.browserTracingIntegration({ router })] });
  router.afterEach((to) => {
    Sentry.setTag('route', routePattern(to));
    Sentry.setTag('route_name', String(to.name ?? ''));
  });
  return true;
}

/** Opaque identifiers only — never names, emails or business details. */
export function setMonitoringContext(ctx: { userId: string | null; organizationId: string | null }) {
  Sentry.setUser(ctx.userId ? { id: ctx.userId } : null);
  Sentry.setTag('organization_id', ctx.organizationId ?? undefined);
}
