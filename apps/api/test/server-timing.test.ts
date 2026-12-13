/**
 * Server-Timing instrumentation (performance task, 2026-12-13; remediation of the independent review's
 * F-02/F-03/F-04 the same day). The collector is per request; the header carries fixed metric names,
 * durations and fixed descriptions only (no query count), and authentication endpoints carry no header.
 * Database timing through the real driver (and concurrent-request isolation with real queries) is in
 * concurrency.pg.test.ts.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RequestTiming } from '../src/shared/server-timing';
import { AUTHENTICATION_PATHS } from '../src/app';
import { PASSWORD, setupTestApp, TEST_ENV, type Client, type TestContext } from './helpers';
import { parseServerTiming } from './server-timing-helpers';

/** The whole header: known names, durations and the fixed descriptions, nothing else. */
const HEADER_FORMAT =
  /^io;dur=\d+(\.\d)?;desc="API I\/O wait \(excl\. CPU\)"(, session;dur=\d+(\.\d)?;desc="Session I\/O wait \(incl\. DB\)")?(, tenant;dur=\d+(\.\d)?;desc="Tenant I\/O wait \(incl\. DB\)")?(, db-wait;dur=\d+(\.\d)?;desc="DB wait \(incl\. pool\/connect\/network\)")?$/;

describe('RequestTiming', () => {
  afterAll(() => vi.restoreAllMocks());

  it('reports io only (no db-wait entry) when no query ran', () => {
    const t = new RequestTiming();
    const m = parseServerTiming(t.header());
    expect(Object.keys(m)).toEqual(['io']);
    expect(m.io!.desc).toBe('API I/O wait (excl. CPU)');
  });

  it('counts overlapping queries once (db-wait is wall time with a query outstanding) and never exceeds io', () => {
    let clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const t = new RequestTiming(); // starts at 1000
    clock = 1010;
    const a = t.queryStarted(); // 1010
    clock = 1015;
    const b = t.queryStarted(); // overlaps a
    clock = 1030;
    a();
    clock = 1040;
    b(); // busy 1010–1040 = 30
    b(); // settling twice is ignored
    clock = 1050;
    const c = t.queryStarted();
    clock = 1055;
    c(); // +5
    clock = 1060;
    t.stage('tenant', 12.34);
    const header = t.header();
    const m = parseServerTiming(header);
    expect(m.io!.dur).toBe(60);
    expect(m['db-wait']!.dur).toBe(35);
    expect(m['db-wait']!.desc).toBe('DB wait (incl. pool/connect/network)');
    expect(m.tenant).toEqual({ dur: 12.3, desc: 'Tenant I/O wait (incl. DB)' });
    // The count is kept internally but never sent.
    expect(t.queryCount).toBe(3);
    expect(header).toMatch(HEADER_FORMAT);
    expect(header).not.toMatch(/quer/i);
    vi.restoreAllMocks();
  });

  it('includes a query still outstanding when the header is built', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const t = new RequestTiming();
    t.queryStarted();
    clock = 7;
    expect(parseServerTiming(t.header())['db-wait']!.dur).toBe(7);
    vi.restoreAllMocks();
  });

  it('keeps separate requests separate', () => {
    const a = new RequestTiming();
    const b = new RequestTiming();
    a.queryStarted()();
    a.stage('session', 1);
    expect(a.queryCount).toBe(1);
    expect(b.queryCount).toBe(0);
    expect(Object.keys(parseServerTiming(a.header()))).toEqual(['io', 'session', 'db-wait']);
    expect(Object.keys(parseServerTiming(b.header()))).toEqual(['io']);
  });

  it('a suppressed collector still collects; only the header is withheld', () => {
    const t = new RequestTiming();
    t.suppress();
    t.queryStarted()();
    expect(t.isSuppressed).toBe(true);
    expect(t.queryCount).toBe(1);
  });
});

describe('Server-Timing header on API responses', () => {
  let ctx: TestContext;
  let owner: Client;
  beforeAll(async () => {
    ctx = await setupTestApp();
    owner = await ctx.registerBusiness();
  });
  afterAll(async () => ctx.close());

  it('successful responses: io and session; business routes add tenant; body and status unchanged', async () => {
    const health = await ctx.client().get('/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ data: { status: 'ok', environment: 'test', release: null, monitoring: 'disabled' } });
    const h = parseServerTiming(health.headers.get('server-timing'));
    expect(h.io).toBeDefined();
    expect(h.session).toBeDefined();
    expect(h.tenant).toBeUndefined();

    const products = await owner.get('/products');
    expect(products.status).toBe(200);
    const p = parseServerTiming(products.headers.get('server-timing'));
    expect(p.session).toBeDefined();
    expect(p.tenant).toBeDefined();
    expect(p.tenant!.dur).toBeLessThanOrEqual(p.io!.dur);
  });

  it('error responses keep their status and body and still carry the header', async () => {
    const anon = await ctx.client().get('/products');
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe('UNAUTHENTICATED');
    expect(parseServerTiming(anon.headers.get('server-timing')).io).toBeDefined();

    const missing = await owner.get(`/products/${crypto.randomUUID()}`);
    expect(missing.status).toBe(404);
    expect(parseServerTiming(missing.headers.get('server-timing')).tenant).toBeDefined();

    const noRoute = await owner.get('/no-such-route');
    expect(noRoute.status).toBe(404);
    expect(noRoute.body.error.code).toBe('NOT_FOUND');
    expect(parseServerTiming(noRoute.headers.get('server-timing')).io).toBeDefined();

    const invalid = await owner.post('/products', { name: '' });
    expect(invalid.status).toBe(422); // existing validation status
    expect(parseServerTiming(invalid.headers.get('server-timing')).io).toBeDefined();
  });

  it('exposes nothing but fixed metric names, durations and fixed descriptions (no query count)', async () => {
    for (const res of [await owner.get('/products'), await owner.get('/me/context'), await ctx.client().get('/health')]) {
      const value = res.headers.get('server-timing')!;
      expect(value).toMatch(HEADER_FORMAT);
      expect(value).not.toMatch(/quer/i);
      expect(value).not.toMatch(/\b(total|db);/);
      expect(value).not.toContain(owner.orgId!);
      // Same-origin app: no CORS and no Timing-Allow-Origin, so other origins cannot read it.
      expect(res.headers.get('timing-allow-origin')).toBeNull();
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('identity routes that load the tenant report one tenant stage (F-04); bodies and statuses unchanged', async () => {
    const context = await owner.get('/me/context');
    expect(context.status).toBe(200);
    expect(context.body.data.organization.id).toBe(owner.orgId);
    expect(context.body.data.permissions).toBe('all');
    expect(Object.keys(context.body.data).sort()).toEqual(['capabilities', 'entitlements', 'member', 'organization', 'permissions', 'settings', 'theme']);
    const c = parseServerTiming(context.headers.get('server-timing'));
    expect(c.session).toBeDefined();
    expect(c.tenant).toBeDefined();
    expect(c.tenant!.dur).toBeLessThanOrEqual(c.io!.dur);
    expect(context.headers.get('server-timing')!.match(/tenant;/g)).toHaveLength(1);

    const prefs = await owner.patch('/me/preferences', { colorMode: 'dark' });
    expect(prefs.status).toBe(200);
    expect(prefs.body).toEqual({ data: { colorMode: 'dark' } });
    expect(parseServerTiming(prefs.headers.get('server-timing')).tenant).toBeDefined();
    expect(prefs.headers.get('server-timing')!.match(/tenant;/g)).toHaveLength(1);
    expect((await owner.get('/me/context')).body.data.member.preferences).toEqual({ colorMode: 'dark' });

    // Validation still runs after the tenant check, unchanged.
    expect((await owner.patch('/me/preferences', { colorMode: 'purple' })).status).toBe(422);
  });

  it('the wrapped identity tenant check still rejects exactly as the business routes do', async () => {
    const other = await ctx.registerBusiness();
    const foreign = { 'x-organization-id': other.orgId! };
    const business = await owner.get('/products', foreign);
    const context = await owner.get('/me/context', foreign);
    expect(context.status).toBe(business.status);
    expect([403, 404]).toContain(context.status);
    expect({ ...context.body.error, requestId: undefined }).toEqual({ ...business.body.error, requestId: undefined });
    // Its stage is still reported on the rejected request.
    expect(parseServerTiming(context.headers.get('server-timing')).tenant).toBeDefined();

    const missingHeader = await owner.get('/me/context', { 'x-organization-id': '' });
    expect(missingHeader.status).toBe(422);
    expect(missingHeader.body.error.message).toBe('X-Organization-Id header is required');

    const anon = await ctx.client().get('/me/context');
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('the PDF engine is not loaded until a PDF is generated', () => {
    const root = join(import.meta.dirname, '..', 'src');
    const src = readFileSync(join(root, 'shared/pdf/respond.ts'), 'utf8');
    expect(src).toMatch(/import type \{[^}]*PdfReport[^}]*\} from '\.\/pdf-report'/);
    expect(src).toContain("await import('./pdf-report')");
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.ts') ? [join(d, f)] : []));
    // Only pdf-report.ts itself may import pdf-lib/fontkit, and nothing may import pdf-report.ts at runtime.
    const offenders = walk(root).filter((f) => !f.endsWith('pdf-report.ts') && !f.endsWith('.d.ts')).filter((f) => {
      const s = readFileSync(f, 'utf8');
      return /from 'pdf-lib'|from 'fontkit'/.test(s) || /^import (?!type)[^;]*from '[^']*pdf-report'/m.test(s);
    });
    expect(offenders).toEqual([]);
  });
});

/**
 * F-03: authentication endpoints send no Server-Timing at all, so neither query counts nor any other
 * processing detail can tell a registered email from an unknown one. Statuses and bodies are pinned to
 * what these endpoints returned before the change (captured 2026-12-13 against a308346 + perf branch).
 */
describe('Server-Timing on authentication endpoints', () => {
  let ctx: TestContext;
  let owner: Client;
  const email = `auth-timing-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const unknown = `nobody-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const redirectTo = `${TEST_ENV.APP_URL}/reset-password`;
  const noTiming = (res: { headers: Headers }, label: string) => expect(res.headers.get('server-timing'), label).toBeNull();
  const withoutRequestId = (body: { error?: Record<string, unknown> }) => ({ ...body, error: body.error && { ...body.error, requestId: undefined } });

  beforeAll(async () => {
    ctx = await setupTestApp();
    owner = await ctx.registerBusiness({ email });
  });
  afterAll(async () => ctx.close());

  it('sign-in: registered and unknown emails get the same status, the same body and no Server-Timing', async () => {
    const registered = await ctx.client().post('/auth/sign-in/email', { email, password: 'wrong-password-123' });
    const missing = await ctx.client().post('/auth/sign-in/email', { email: unknown, password: 'wrong-password-123' });
    expect(registered.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(registered.body).toEqual({ message: 'Invalid email or password', code: 'INVALID_EMAIL_OR_PASSWORD' });
    expect(missing.body).toEqual(registered.body);
    noTiming(registered, 'sign-in, registered email');
    noTiming(missing, 'sign-in, unknown email');
    // No timing-shaped header of any other name either: the header sets are identical.
    expect([...registered.headers.keys()].sort()).toEqual([...missing.headers.keys()].sort());

    // Signing in still works and still sets the session cookie.
    const ok = await ctx.client().post('/auth/sign-in/email', { email, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.user.email).toBe(email);
    expect(ok.headers.getSetCookie().some((c) => c.startsWith('better-auth.session_token='))).toBe(true);
    noTiming(ok, 'sign-in success');
  });

  it('password reset: registered and unknown emails behave identically and send no Server-Timing', async () => {
    const registered = await ctx.client().post('/auth/request-password-reset', { email, redirectTo });
    const missing = await ctx.client().post('/auth/request-password-reset', { email: unknown, redirectTo });
    expect(registered.status).toBe(200);
    expect(missing.status).toBe(200);
    expect(registered.body).toEqual({ status: true, message: 'If this email exists in our system, check your email for the reset link' });
    expect(missing.body).toEqual(registered.body);
    noTiming(registered, 'reset request, registered');
    noTiming(missing, 'reset request, unknown');

    const badToken = await ctx.client().post('/auth/reset-password', { newPassword: 'a-brand-new-password-1', token: 'bogus' });
    expect(badToken.status).toBe(400);
    expect(badToken.body).toEqual({ message: 'Invalid token', code: 'INVALID_TOKEN' });
    noTiming(badToken, 'reset with a bad token');
  });

  it('registration, sign-in options, session, sign-out and password changes send no Server-Timing', async () => {
    const fresh = await ctx.client().post('/registration', { name: 'New Owner', email: `new-${crypto.randomUUID().slice(0, 8)}@example.com`, password: PASSWORD, businessName: 'New Shop' });
    expect(fresh.status).toBe(201);
    noTiming(fresh, 'registration');

    const taken = await ctx.client().post('/registration', { name: 'Again', email, password: PASSWORD, businessName: 'Again Shop' });
    expect(taken.status).toBe(409);
    expect(withoutRequestId(taken.body)).toEqual({ error: { code: 'CONFLICT', message: 'User already exists. Use another email.', requestId: undefined } });
    noTiming(taken, 'registration, existing email');

    const options = await ctx.client().get('/sign-in-options');
    expect(options.status).toBe(200);
    expect(options.body).toEqual({ data: { google: false, passwordResetEmail: true } });
    noTiming(options, 'sign-in options');

    const anonSession = await ctx.client().get('/auth/get-session');
    expect(anonSession.status).toBe(200);
    expect(anonSession.body).toBeNull();
    noTiming(anonSession, 'get-session, anonymous');
    const session = await owner.get('/auth/get-session');
    expect(session.body.user.email).toBe(email);
    noTiming(session, 'get-session, signed in');

    const wrongCurrent = await owner.post('/me/password', { currentPassword: 'wrong-password-123', newPassword: 'new-password-9876' });
    expect(wrongCurrent.status).toBe(400);
    expect(withoutRequestId(wrongCurrent.body)).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Invalid password', requestId: undefined } });
    noTiming(wrongCurrent, 'change password, wrong current');

    const hasPassword = await owner.post('/me/password/new', { newPassword: 'new-password-9876' });
    expect(hasPassword.status).toBe(422);
    noTiming(hasPassword, 'set password when one exists');

    const signOut = await (await ctx.signIn(email, PASSWORD)).post('/auth/sign-out');
    expect(signOut.status).toBe(200);
    noTiming(signOut, 'sign-out');
  });

  it('rejections before the route (cross-origin, unknown auth path) send no Server-Timing either', async () => {
    const crossOrigin = await ctx.client().request('POST', '/auth/sign-in/email', { email, password: PASSWORD }, { origin: 'https://evil.example' });
    expect(crossOrigin.status).toBe(403);
    noTiming(crossOrigin, 'cross-origin sign-in');

    const unknownAuthPath = await ctx.client().get('/auth/no-such-endpoint');
    expect(unknownAuthPath.status).toBe(404);
    noTiming(unknownAuthPath, 'unknown /auth path');
  });

  it('only authentication paths are exempt; other signed-in identity routes keep the header', async () => {
    expect([...AUTHENTICATION_PATHS]).toEqual(['/auth/*', '/registration', '/sign-in-options', '/me/password', '/me/password/new']);
    expect(parseServerTiming((await owner.get('/me')).headers.get('server-timing')).session).toBeDefined();
    expect(parseServerTiming((await owner.get('/me/context')).headers.get('server-timing')).tenant).toBeDefined();
  });
});
