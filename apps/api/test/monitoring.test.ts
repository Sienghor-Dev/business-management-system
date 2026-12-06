/** Phase 8 — F-18: error monitoring configuration, capture rules and redaction (no Sentry account needed). */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { REDACTED } from '@bms/shared';
import { monitoring, monitoringStatus, MonitoringTestError, sentryOptions } from '../src/shared/monitoring';
import { setupTestApp, TEST_ENV, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());
afterEach(() => vi.restoreAllMocks());

describe('monitoring configuration', () => {
  it('local development and tests run without credentials: Sentry is not initialised', () => {
    expect(sentryOptions(TEST_ENV)).toBeUndefined();
    expect(monitoringStatus({ ...TEST_ENV, ENVIRONMENT: 'development' })).toBe('disabled');
  });

  it('staging and production without a DSN are reported as missing configuration', () => {
    expect(monitoringStatus({ ...TEST_ENV, ENVIRONMENT: 'staging' })).toBe('missing');
    expect(monitoringStatus({ ...TEST_ENV, ENVIRONMENT: 'production' })).toBe('missing');
    expect(monitoringStatus({ ...TEST_ENV, ENVIRONMENT: 'production', SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' })).toBe('configured');
  });

  it('identifies environment and release, and scrubs every event before sending', () => {
    const o = sentryOptions({ ...TEST_ENV, ENVIRONMENT: 'staging', SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1', SENTRY_RELEASE: 'abc1234', SENTRY_TRACES_SAMPLE_RATE: '5' })!;
    expect(o).toMatchObject({ environment: 'staging', release: 'abc1234', tracesSampleRate: 1 });
    const event = o.beforeSend!(
      {
        type: undefined,
        request: { url: '/api/v1/me/password?token=t', headers: { cookie: 'better-auth.session_token=s', authorization: 'Bearer x.y.z', 'x-request-id': 'r1' }, data: { currentPassword: 'old-secret', newPassword: 'new-secret' } },
        user: { id: 'u1', email: 'owner@example.com' },
        extra: { context: { verificationId: 'v1', password: 'p', pin: '9999', salary: '1500000', bankAccountNumber: '000123', taxId: 'K001', employeeCode: 'E7' } },
      } as never,
      {} as never,
    ) as any;
    const text = JSON.stringify(event);
    for (const secret of ['old-secret', 'new-secret', 'better-auth.session_token=s', 'Bearer x.y.z', 'owner@example.com', '9999', '1500000', '000123', 'K001', 'E7']) expect(text).not.toContain(secret);
    expect(event.request.headers).toEqual({ 'x-request-id': 'r1' });
    expect(event.request.data).toBe(REDACTED);
    expect(event.extra.context.verificationId).toBe('v1');
  });
});

describe('what gets reported', () => {
  it('unhandled exceptions (5xx) are captured with request correlation; the client gets only a request id', async () => {
    const spy = vi.spyOn(monitoring, 'captureServerError').mockImplementation(() => {});
    const admin = await ctx.registerBusiness({ email: 'monitor-admin@example.com' });
    await ctx.makePlatformAdmin('monitor-admin@example.com');
    const res = await admin.post('/platform/monitoring/test-error', { verificationId: 'verify-1234', password: 'should-not-leak' });
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId: expect.any(String) });
    expect(JSON.stringify(res.body)).not.toContain('should-not-leak');
    expect(spy).toHaveBeenCalledTimes(1);
    const [c, err] = spy.mock.calls[0]!;
    expect(err).toBeInstanceOf(MonitoringTestError);
    expect((err as MonitoringTestError).verificationId).toBe('verify-1234');
    expect(c.get('requestId')).toBe(res.body.error.requestId);
    expect(res.headers.get('x-request-id')).toBe(res.body.error.requestId);
  });

  it('expected client errors (401/403/404/422) are not reported as incidents', async () => {
    const spy = vi.spyOn(monitoring, 'captureServerError').mockImplementation(() => {});
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/platform/monitoring/test-error', { verificationId: 'verify-5678' })).status).toBe(403);
    expect((await owner.get('/products/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await owner.post('/products', {})).status).toBe(422);
    expect((await ctx.client().get('/me')).status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  it('/health reports environment, release and monitoring status', async () => {
    const res = await ctx.client().get('/health');
    expect(res.body.data).toEqual({ status: 'ok', environment: 'test', release: null, monitoring: 'disabled' });
  });
});
