import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ init: vi.fn(), setTag: vi.fn(), setUser: vi.fn(), browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })) }));
vi.mock('@sentry/vue', () => sentry);

import { initMonitoring, monitoringOptions, routePattern } from './monitoring';

const router = () => {
  const hooks: ((to: unknown) => void)[] = [];
  return { afterEach: (h: (to: unknown) => void) => hooks.push(h), fire: (to: unknown) => hooks.forEach((h) => h(to)) };
};

describe('frontend monitoring', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is off without a DSN (local development)', () => {
    expect(monitoringOptions({ MODE: 'development' })).toBeNull();
    expect(initMonitoring({} as never, router() as never, { MODE: 'development' })).toBe(false);
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('initialises with environment, release, router tracing and same-origin trace propagation', () => {
    const r = router();
    expect(initMonitoring({} as never, r as never, { MODE: 'production', VITE_SENTRY_DSN: 'https://k@o1.ingest.sentry.io/2', VITE_ENVIRONMENT: 'staging', VITE_SENTRY_RELEASE: 'abc1234' })).toBe(true);
    const opts = sentry.init.mock.calls[0]![0];
    expect(opts).toMatchObject({ environment: 'staging', release: 'abc1234', tracesSampleRate: 0.1 });
    expect(opts.tracePropagationTargets[0].test('/api/v1/sales')).toBe(true);
    expect(opts.tracePropagationTargets[0].test('https://other.example.com/api')).toBe(false);
    expect(sentry.browserTracingIntegration).toHaveBeenCalledWith({ router: r });
    r.fire({ matched: [{ path: '/sales' }, { path: '/sales/:id' }], name: 'sale-detail', fullPath: '/sales/123?customer=secret' });
    expect(sentry.setTag).toHaveBeenCalledWith('route', '/sales/:id');
    expect(JSON.stringify(sentry.setTag.mock.calls)).not.toContain('secret');
  });

  it('scrubs events and breadcrumbs before sending', () => {
    const o = monitoringOptions({ MODE: 'production', VITE_SENTRY_DSN: 'https://k@o1.ingest.sentry.io/2' })!;
    const e = o.beforeSend({ request: { url: '/login?password=x', data: { password: 'x', pin: '1234' } }, user: { id: 'u', email: 'a@b.c' } } as never) as any;
    expect(JSON.stringify(e)).not.toMatch(/"x"|1234|a@b\.c/);
    const b = o.beforeBreadcrumb({ category: 'fetch', data: { url: '/api/v1/auth/reset-password?token=t0k3n' } } as never) as any;
    expect(b.data.url).not.toContain('t0k3n');
  });

  it('route pattern never includes ids or query strings', () => {
    expect(routePattern({ matched: [{ path: '/payroll/runs/:id' }] })).toBe('/payroll/runs/:id');
  });
});
