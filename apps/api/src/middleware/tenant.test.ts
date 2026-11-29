import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { PermissionCode } from '@bms/contracts';
import type { AppEnv } from '../config/env';
import type { TenantContext } from '../shared/context';
import { errorResponse } from '../shared/errors';
import { requires } from './tenant';

/** A route guarded like GET /payroll/summary, called by a synthetic tenant. */
function call(method: 'GET' | 'POST', opts: { isOwner?: boolean; permissions: PermissionCode[]; features: TenantContext['entitlements']['features'] }) {
  const app = new Hono<AppEnv>();
  app.onError((e, c) => errorResponse(c, e));
  app.use('*', async (c, next) => {
    c.set('tenant', {
      organizationId: 'o', organization: { id: 'o', name: 'O', baseCurrency: 'KHR', timezone: 'Asia/Phnom_Penh', status: 'active' }, userId: 'u', memberId: 'm',
      isOwner: opts.isOwner ?? false, mustChangePassword: false, permissions: new Set(opts.permissions), entitlements: { features: opts.features, limits: {}, subscriptions: [] },
    } as TenantContext);
    await next();
  });
  app.on(method, '/x', requires('payroll.view', 'finance_reports.view'), (c) => c.json({ ok: true }));
  return app.request('/x', { method });
}

describe('requires() — audit F-15', () => {
  const financeOnly = { 'finance.reports': 'full', 'payroll.core': 'none' } as const;
  it('a permission counts only when its own feature is entitled', async () => {
    // Holds payroll.view, but payroll is not entitled; finance reports is. Previously allowed.
    expect((await call('GET', { permissions: ['payroll.view'], features: financeOnly })).status).toBe(402);
    expect((await call('GET', { permissions: ['finance_reports.view'], features: financeOnly })).status).toBe(200);
    expect((await call('GET', { permissions: ['payroll.view'], features: { 'payroll.core': 'full' } })).status).toBe(200);
  });
  it('keeps the existing rules: no permission → 403, nothing entitled → 402, read-only allows reads only, owner passes', async () => {
    expect((await call('GET', { permissions: [], features: financeOnly })).status).toBe(403);
    expect((await call('GET', { permissions: ['finance_reports.view'], features: {} })).status).toBe(402);
    expect((await call('GET', { permissions: ['finance_reports.view'], features: { 'finance.reports': 'read_only' } })).status).toBe(200);
    expect((await call('POST', { permissions: ['finance_reports.view'], features: { 'finance.reports': 'read_only' } })).status).toBe(402);
    expect((await call('GET', { isOwner: true, permissions: [], features: financeOnly })).status).toBe(200);
  });
});
