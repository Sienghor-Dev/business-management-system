/**
 * Post-deploy functional verification of a deployed environment (Phase 8, item 7).
 *
 *   BASE_URL=https://staging.example.com \
 *   STAGING_ADMIN_EMAIL=… STAGING_ADMIN_PASSWORD=… \          # a platform super admin on that environment
 *   SENTRY_AUTH_TOKEN=… SENTRY_ORG=… SENTRY_PROJECT=… \       # to prove the test exception arrived, redacted
 *   pnpm --filter @bms/api exec tsx scripts/staging-verification.ts --expect-env staging --report ../../docs/reports/staging-run.md
 *
 * Runs over HTTP against the real Worker (→ Hyperdrive → Neon), so every read is an authoritative
 * read through the production path. It creates two throw-away businesses named "Verification <id>".
 * Each check is PASS, FAIL or NOT RUN (missing credential) — never assumed. Exit 1 unless all PASS.
 *
 * Database connectivity, migrations, bindings and the Hyperdrive caching setting are verified before
 * deploy by scripts/verify-deployment.ts; this script proves the behaviour those settings imply.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type Status = 'PASS' | 'FAIL' | 'NOT RUN';
/** Responses of the API under test are untyped JSON; checks assert on them explicitly. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
export interface CheckResult { id: number; name: string; status: Status; detail: string; ms: number }

class Session {
  cookies = new Map<string, string>();
  orgId: string | null = null;
  constructor(readonly base: string) {}
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    // The API accepts writes only from APP_URL; when the Worker is reached directly, APP_ORIGIN overrides.
    const h: Record<string, string> = { origin: process.env.APP_ORIGIN ?? new URL(this.base).origin, ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (this.orgId && !('x-organization-id' in headers)) h['x-organization-id'] = this.orgId;
    const res = await fetch(`${this.base}/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      const [name, value] = [pair!.slice(0, i), pair!.slice(i + 1)];
      if (!value || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json: Json;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json, requestId: res.headers.get('x-request-id') };
  }
  get = (p: string, h?: Record<string, string>) => this.req('GET', p, undefined, h);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  patch = (p: string, b: unknown) => this.req('PATCH', p, b);
}

class CheckFailure extends Error {}
const expect = (cond: unknown, msg: string) => { if (!cond) throw new CheckFailure(msg); };
const stockOf = async (s: Session, productId: string) => {
  const r = await s.get(`/products/${productId}`);
  expect(r.status === 200, `GET product ${r.status}`);
  return (r.body.data.balances as { quantity: string }[]).reduce((n, b) => n + Number(b.quantity), 0);
};

export async function runVerification(base: string, opts: { expectEnv: string; adminEmail?: string; adminPassword?: string; sentry?: { token: string; org: string; project: string; host?: string } }) {
  const run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const password = `Verify-${run}-pw-0123456789`;
  const results: CheckResult[] = [];
  const state: Record<string, Json> = {};
  const check = async (id: number, name: string, fn: () => Promise<string>, needs?: string) => {
    const t = Date.now();
    if (needs) return void results.push({ id, name, status: 'NOT RUN', detail: needs, ms: 0 });
    try {
      results.push({ id, name, status: 'PASS', detail: await fn(), ms: Date.now() - t });
    } catch (err) {
      results.push({ id, name, status: 'FAIL', detail: (err as Error).message, ms: Date.now() - t });
    }
  };
  const owner = new Session(base), other = new Session(base);
  const register = async (s: Session, tag: string) => {
    const r = await s.post('/registration', { name: `Verifier ${tag}`, email: `verify-${tag}-${run}@example.com`, password, businessName: `Verification ${tag} ${run}` });
    expect(r.status === 201, `registration ${tag}: ${r.status} ${JSON.stringify(r.body?.error ?? '')}`);
    s.orgId = r.body.data.organization.id;
    return r.body.data;
  };

  await check(1, 'Database connectivity (through Worker → Hyperdrive → Neon)', async () => {
    const h = await owner.get('/health');
    expect(h.status === 200 && h.body.data.status === 'ok', `health ${h.status}`);
    expect(h.body.data.environment === opts.expectEnv, `environment is "${h.body.data.environment}", expected "${opts.expectEnv}"`);
    state.health = h.body.data;
    const reg = await register(owner, 'a'); // first statement that needs the database
    return `health ok (release ${h.body.data.release ?? 'unset'}); registration wrote business ${reg.organization.id}`;
  });
  await check(2, 'Migrations (schema serves Phase 8 endpoints)', async () => {
    const t = await owner.post('/subscription/trials', { planCode: 'business' });
    expect(t.status === 201, `Business trial ${t.status}`);
    const it = await owner.get('/finance/tax/income-tax');
    expect(it.status === 200 && it.body.data.rules.length >= 2, `income-tax config ${it.status}`);
    const pension = (await owner.get('/finance/tax')).body.data.contributions.filter((c: Json) => c.code === 'NSSF-PENSION');
    expect(pension.some((p: Json) => p.effectiveFrom === '2027-10-01'), 'pension phase-2 version missing');
    return 'income_tax_rules and NSSF phase-2 present (migration 0006); applied-migration list checked by verify-deployment.ts';
  });
  await check(3, 'Authentication and session', async () => {
    const me = await owner.get('/me');
    expect(me.status === 200, `/me ${me.status}`);
    const s2 = new Session(base);
    const bad = await s2.post('/auth/sign-in/email', { email: me.body.data.user.email, password: 'wrong-password-123' });
    expect(bad.status >= 400, `wrong password accepted (${bad.status})`);
    const ok = await s2.post('/auth/sign-in/email', { email: me.body.data.user.email, password });
    expect(ok.status === 200, `sign-in ${ok.status}`);
    expect((await s2.get('/me')).status === 200, 'session cookie not honoured');
    await s2.post('/auth/sign-out', {});
    const after = await s2.get('/me');
    expect(after.status === 401, `after sign-out /me returned ${after.status} (stale session?)`);
    return 'sign-in, wrong password rejected, session honoured, sign-out takes effect on the next request';
  });
  await check(4, 'Tenant isolation', async () => {
    await register(other, 'b');
    const p = await owner.post('/products', { name: `Iso ${run}`, sku: `ISO-${run}`, sellingPrice: '1000', initialStock: '1' });
    expect(p.status === 201, `product ${p.status}`);
    const cross = await other.get(`/products/${p.body.data.id}`);
    expect(cross.status === 404 || cross.status === 403, `other tenant read own-org product id: ${cross.status}`);
    const header = await other.get('/products', { 'x-organization-id': owner.orgId! });
    expect(header.status === 403, `other tenant with foreign X-Organization-Id: ${header.status}`);
    return `foreign id → ${cross.status}; foreign header → 403`;
  });
  await check(5, 'Product and stock workflows', async () => {
    const p = await owner.post('/products', { name: `Tea ${run}`, sku: `TEA-${run}`, sellingPrice: '5000', initialStock: '10' });
    expect(p.status === 201, `product ${p.status}`);
    state.productId = p.body.data.id;
    expect((await stockOf(owner, state.productId)) === 10, 'initial stock not 10');
    const op = await owner.post('/stock/operations', { type: 'receipt', reason: 'verification', lines: [{ productId: state.productId, quantity: '5' }] });
    expect(op.status === 201, `receipt ${op.status}`);
    const q = await stockOf(owner, state.productId);
    expect(q === 15, `stock after receipt read back as ${q}, expected 15`);
    return 'create with opening stock 10, receipt +5 → 15 read back immediately';
  });
  await check(6, 'Sales and refunds', async () => {
    const sale = await owner.post('/sales', { lines: [{ productId: state.productId, quantity: '3' }], payments: [{ method: 'cash', amount: '15000' }] });
    expect(sale.status === 201, `sale ${sale.status}`);
    state.sale = sale.body.data;
    const refund = await owner.post(`/sales/${state.sale.id}/refunds`, { reason: 'verification', restock: true, method: 'cash', lines: [{ saleLineId: state.sale.lines[0].id, quantity: '1' }] });
    expect(refund.status === 201, `refund ${refund.status}`);
    const s = await owner.get(`/sales/${state.sale.id}`);
    expect(s.status === 200, `sale read ${s.status}`);
    return `sale ${state.sale.saleNo} 15,000; refund of 1 unit recorded`;
  });
  await check(7, 'Read-after-write consistency (authoritative reads)', async () => {
    const reads: number[] = [];
    for (let i = 0; i < 5; i++) reads.push(await stockOf(owner, state.productId));
    expect(reads.every((q) => q === 13), `stock reads after sale/refund: ${reads.join(', ')} (expected 13 every time)`);
    const before = await stockOf(owner, state.productId);
    const sale = await owner.post('/sales', { lines: [{ productId: state.productId, quantity: '1' }], payments: [{ method: 'cash', amount: '5000' }] });
    const immediately = await stockOf(owner, state.productId);
    expect(sale.status === 201 && immediately === before - 1, `sale then immediate read: ${before} → ${immediately}`);
    const list = await owner.get('/sales?limit=5');
    expect(JSON.stringify(list.body).includes(sale.body.data.id), 'new sale missing from the immediate sales list');
    return `5 consecutive reads = 13; sale → stock ${before}→${immediately} on the very next request; sale listed immediately`;
  });
  await check(8, 'Accounting postings', async () => {
    const tb = await owner.get('/finance/trial-balance');
    expect(tb.status === 200, `trial balance ${tb.status}`);
    expect(tb.body.data.balanced === true, 'trial balance not balanced');
    const rev = tb.body.data.rows.find((r: Json) => r.code === '4100');
    expect(rev && Number(rev.closingCredit) - Number(rev.closingDebit) > 0, 'no sales revenue posted');
    return `trial balance balanced; sales revenue ${rev.closingCredit}`;
  });
  await check(9, 'Payroll calculations', async () => {
    const e = await owner.post('/payroll/employees', { employeeCode: `V${run}`.slice(0, 20), firstName: 'Verify', lastName: 'Staff', hireDate: '2024-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: '4000000', currency: 'KHR', effectiveFrom: '2024-01-01' } });
    expect(e.status === 201, `employee ${e.status}`);
    const r = await owner.post('/payroll/runs', { name: 'Verification Oct 2027', periodStart: '2027-10-01', periodEnd: '2027-10-31', paymentDate: '2027-10-31' });
    expect(r.status === 201, `run ${r.status}`);
    const calc = await owner.post(`/payroll/runs/${r.body.data.id}/calculate`);
    expect(calc.status === 200, `calculate ${calc.status}`);
    const slip = calc.body.data.payslips[0];
    const items = (await owner.get(`/payroll/runs/${r.body.data.id}/payslips/${slip.id}`)).body.data.items;
    const pension = items.filter((i: Json) => i.code === 'NSSF-PENSION').map((i: Json) => Number(i.amount)).sort();
    expect(JSON.stringify(pension) === JSON.stringify([60000, 60000]), `pension Oct 2027 at 4,000,000: ${pension.join(', ')} (expected 60,000 employee + 60,000 employer on the 1,500,000 ceiling)`);
    return 'Oct 2027 payroll uses the 4% + 4% pension version, capped at KHR 1,500,000';
  });
  const admin = new Session(base);
  await check(10, 'Subscription activation and expiration', async () => {
    const ctx = await owner.get('/me/context');
    expect(ctx.body.data.entitlements.features['finance.ledger'] === 'full', 'Business trial not active immediately after activation');
    const signIn = await admin.post('/auth/sign-in/email', { email: opts.adminEmail, password: opts.adminPassword });
    expect(signIn.status === 200, `admin sign-in ${signIn.status}`);
    const org = await admin.get(`/platform/organizations/${owner.orgId}`);
    expect(org.status === 200, `platform organization ${org.status}`);
    const trial = (org.body.data.subscriptions as { id: string; status: string }[]).find((x) => x.status === 'trial')?.id;
    expect(trial, 'trial subscription id not found');
    const exp = await admin.patch(`/platform/organizations/${owner.orgId}/subscriptions/${trial}`, { status: 'expired', note: 'staging verification' });
    expect(exp.status === 200, `expire ${exp.status}`);
    const after = await owner.post('/finance/journals', { entryDate: new Date().toISOString().slice(0, 10), description: 'x', lines: [] });
    expect(after.status === 402, `write to Finance after expiry returned ${after.status} (expected 402 immediately)`);
    return 'trial active immediately; expired by platform admin → next Finance write 402';
  }, opts.adminEmail && opts.adminPassword ? undefined : 'STAGING_ADMIN_EMAIL / STAGING_ADMIN_PASSWORD not provided');
  await check(11, 'Hyperdrive: no stale authorization reads', async () => {
    const staffEmail = `verify-staff-${run}@example.com`;
    const roles = (await owner.get('/roles')).body.data as Json[];
    const created = await owner.post('/users', { name: 'Verify Staff', email: staffEmail, temporaryPassword: `Temp-${run}-123456`, roleIds: [roles.find((r) => r.templateKey === 'cashier')?.id ?? roles[1].id] });
    expect(created.status === 201, `create staff ${created.status}`);
    const staff = new Session(base);
    staff.orgId = owner.orgId;
    const signIn = await staff.post('/auth/sign-in/email', { email: staffEmail, password: `Temp-${run}-123456` });
    expect(signIn.status === 200, `staff sign-in ${signIn.status} ${JSON.stringify(signIn.body).slice(0, 160)}`);
    expect((await staff.post('/me/password', { currentPassword: `Temp-${run}-123456`, newPassword: password })).status === 200, 'staff password change');
    expect((await staff.get('/me/context')).status === 200, 'staff access before deactivation');
    const t = Date.now();
    expect((await owner.post(`/users/${created.body.data.id}/deactivate`)).status === 200, 'deactivate');
    const after = await staff.get('/me/context');
    expect(after.status === 403, `deactivated member still served (${after.status}) — query caching may be on`);
    return `deactivated member refused on the next request (${Date.now() - t} ms); configuration check in verify-deployment.ts`;
  });
  await check(12, 'Error monitoring: controlled exception received and redacted', async () => {
    expect(state.health?.monitoring === 'configured', `/health reports monitoring "${state.health?.monitoring}"`);
    const verificationId = `verify-${run}`;
    const secrets = { password: `pw-${run}`, token: `tok-${run}`, salary: `9${run.length}12345`, bankAccountNumber: `ACC${run}`, pin: '4321' };
    const r = await admin.post('/platform/monitoring/test-error', { verificationId, ...secrets });
    expect(r.status === 500, `test-error returned ${r.status}`);
    const s = opts.sentry!;
    const api = (path: string) => fetch(`${s.host ?? 'https://sentry.io'}/api/0${path}`, { headers: { authorization: `Bearer ${s.token}` } }).then((x) => x.json() as Promise<Json>);
    let event: Json = null;
    for (let i = 0; i < 12 && !event; i++) {
      await new Promise((res) => setTimeout(res, 5000));
      const issues = await api(`/projects/${s.org}/${s.project}/issues/?query=${encodeURIComponent(verificationId)}&statsPeriod=1h`);
      if (Array.isArray(issues) && issues[0]) event = await api(`/issues/${issues[0].id}/events/latest/`);
    }
    expect(event, `no Sentry event for ${verificationId} within 60 s`);
    const text = JSON.stringify(event);
    const leaked = Object.values(secrets).filter((v) => text.includes(v));
    expect(!leaked.length, `sensitive values present in the Sentry event: ${leaked.length} field(s)`);
    const tags = Object.fromEntries((event.tags ?? []).map((t: Json) => [t.key, t.value]));
    expect(tags.environment === opts.expectEnv, `event environment ${tags.environment}`);
    expect(tags.request_id === r.requestId, 'event not correlated with the request id');
    return `event ${event.eventID} received; environment ${tags.environment}; release ${tags.release ?? 'n/a'}; request id correlated; 0 of ${Object.keys(secrets).length} sensitive values present`;
  }, opts.adminEmail && opts.adminPassword ? (opts.sentry ? undefined : 'SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT not provided') : 'STAGING_ADMIN_EMAIL / STAGING_ADMIN_PASSWORD not provided');

  return { run, base, at: new Date().toISOString(), results };
}

export function renderReport(r: Awaited<ReturnType<typeof runVerification>>) {
  const passed = r.results.every((x) => x.status === 'PASS');
  return [
    `# Deployment verification run ${r.run}`, '',
    `* Target: ${r.base}`, `* Time: ${r.at}`, `* Result: **${passed ? 'ALL PASSED' : 'NOT VERIFIED'}** (${r.results.filter((x) => x.status === 'PASS').length}/${r.results.length} passed)`, '',
    '| # | Check | Result | Evidence | ms |', '|---|---|---|---|---|',
    ...r.results.map((x) => `| ${x.id} | ${x.name} | ${x.status === 'PASS' ? '✅ PASS' : x.status === 'FAIL' ? '❌ FAIL' : '⏸ NOT RUN'} | ${x.detail.replace(/\|/g, '\\|')} | ${x.ms} |`),
  ].join('\n');
}

async function main() {
  const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const base = (process.env.BASE_URL ?? '').replace(/\/$/, '');
  if (!base) { console.error('BASE_URL is required'); process.exit(2); }
  const e = process.env;
  const result = await runVerification(base, {
    expectEnv: arg('--expect-env') ?? 'staging',
    adminEmail: e.STAGING_ADMIN_EMAIL, adminPassword: e.STAGING_ADMIN_PASSWORD,
    sentry: e.SENTRY_AUTH_TOKEN && e.SENTRY_ORG && e.SENTRY_PROJECT ? { token: e.SENTRY_AUTH_TOKEN, org: e.SENTRY_ORG, project: e.SENTRY_PROJECT, host: e.SENTRY_HOST } : undefined,
  });
  const report = renderReport(result);
  const out = arg('--report');
  if (out) writeFileSync(out, `${report}\n`);
  if (e.GITHUB_STEP_SUMMARY) writeFileSync(e.GITHUB_STEP_SUMMARY, `${report}\n`, { flag: 'a' });
  process.stdout.write(`${report}\n`);
  process.exit(result.results.every((x) => x.status === 'PASS') ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
