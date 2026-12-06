/**
 * Regression test for audit finding F-06: production must use Hyperdrive with query caching
 * disabled, and the deploy job must refuse to deploy otherwise. The Cloudflare side cannot run
 * here; this pins the gate's logic and its wiring into CI and the deployment guide.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cachingProblems, hyperdriveIds, stripJsonComments } from '../scripts/hyperdrive-config';
import { configProblems, isolationProblems, migrationProblems, originProblems, parseWrangler, secretProblems } from '../scripts/verify-deployment';

const root = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('F-06 Hyperdrive caching gate', () => {
  it('reads Hyperdrive ids per environment from wrangler.jsonc (comments, URLs with //, trailing commas)', () => {
    const text = '{ // c\n "hyperdrive": [{ "id": "aaa", "localConnectionString": "postgres://x@y/z" }],\n /* b */ "env": { "production": { "hyperdrive": [{ "id": "bbb" },] } } }';
    expect(JSON.parse(stripJsonComments(text)).hyperdrive[0].localConnectionString).toBe('postgres://x@y/z');
    expect(hyperdriveIds(text)).toEqual(['aaa']);
    expect(hyperdriveIds(text, 'production')).toEqual(['bbb']);
    expect(hyperdriveIds(read('apps/api/wrangler.jsonc'), 'production')).toHaveLength(1);
  });

  it('passes only when caching is explicitly disabled', () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(cachingProblems(id, `⛅️ wrangler\n{"id":"${id}","caching":{"disabled":true}}`)).toEqual([]);
    expect(cachingProblems(id, `{"id":"${id}","caching":{"disabled":false,"max_age":60}}`)[0]).toMatch(/caching enabled/);
    expect(cachingProblems(id, `{"id":"${id}"}`)[0]).toMatch(/caching enabled/); // default is ON
    expect(cachingProblems(id, 'Error: not found')[0]).toMatch(/Could not read/);
    expect(cachingProblems('00000000000000000000000000000000', '')[0]).toMatch(/placeholder/);
  });

  it('the deploy job runs the gate before deploying, and the guide creates Hyperdrive with --caching-disabled', () => {
    const ci = read('.github/workflows/ci.yml');
    const precheck = ci.indexOf('scripts/verify-deployment.ts --env production --skip-db');
    const gate = ci.indexOf('scripts/verify-deployment.ts --env production\n');
    expect(precheck).toBeGreaterThan(0);
    expect(precheck).toBeLessThan(ci.indexOf('name: Migrate production database'));
    expect(gate).toBeGreaterThan(ci.indexOf('name: Migrate production database'));
    expect(gate).toBeLessThan(ci.indexOf('wrangler deploy --env production'));
    const guide = read('docs/deployment-guide.md');
    expect(guide).toMatch(/wrangler hyperdrive create bms-db [^\n]*--caching-disabled/);
  });

  it('F-18: the deploy job rejects the placeholder APP_URL before migrating or deploying', () => {
    const ci = read('.github/workflows/ci.yml');
    const guard = ci.indexOf("grep -q 'app.example.com' apps/api/wrangler.jsonc");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(ci.indexOf('name: Migrate production database'));
    // Production now has its real origin (2026-12-06); the guard stays for any future placeholder.
    expect(read('apps/api/wrangler.jsonc')).not.toContain('app.example.com');
  });
});

/** Phase 8 — full pre-deploy gate (scripts/verify-deployment.ts) and the staging pipeline. */
describe('Phase 8 deployment verification gate', () => {
  const good = () => parseWrangler(`{
    "compatibility_flags": ["nodejs_compat"],
    "env": {
      "staging": {
        "vars": { "ENVIRONMENT": "staging", "APP_URL": "https://staging.bms.test" },
        "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "aaaa1111" }],
        "r2_buckets": [{ "binding": "FILES", "bucket_name": "bms-files-staging" }],
        "ratelimits": [{ "name": "AUTH_RATE_LIMITER", "namespace_id": "2001" }, { "name": "API_RATE_LIMITER", "namespace_id": "2002" }],
        "version_metadata": { "binding": "CF_VERSION_METADATA" },
        "observability": { "enabled": true, "issues": { "enabled": true }, "redact_query_string": true },
        "triggers": { "crons": ["15 * * * *"] },
      },
      "production": {
        "vars": { "ENVIRONMENT": "production", "APP_URL": "https://bms.test" },
        "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "bbbb2222" }],
        "r2_buckets": [{ "binding": "FILES", "bucket_name": "bms-files" }],
        "ratelimits": [{ "name": "AUTH_RATE_LIMITER", "namespace_id": "1001" }, { "name": "API_RATE_LIMITER", "namespace_id": "1002" }],
        "version_metadata": { "binding": "CF_VERSION_METADATA" },
        "observability": { "enabled": true, "issues": { "enabled": true }, "redact_query_string": true },
        "triggers": { "crons": ["15 * * * *"] },
      },
    },
  }`);

  it('accepts a complete, isolated configuration', () => {
    expect(configProblems(good(), 'staging')).toEqual([]);
    expect(configProblems(good(), 'production')).toEqual([]);
    expect(isolationProblems(good())).toEqual([]);
  });

  it('rejects placeholders, missing bindings, observability/Issues off, and wrong ENVIRONMENT', () => {
    const c = good();
    const s = c.env!.staging!;
    s.vars = { ENVIRONMENT: 'production', APP_URL: 'https://staging.app.example.com' };
    s.hyperdrive = [{ binding: 'HYPERDRIVE', id: '00000000000000000000000000000000' }];
    s.r2_buckets = [];
    s.observability = { enabled: true };
    delete s.version_metadata;
    const p = configProblems(c, 'staging').join('\n');
    for (const m of [/ENVIRONMENT must be "staging"/, /APP_URL must be the real https origin/, /placeholder/, /no FILES/, /Workers Issues/, /CF_VERSION_METADATA/, /redact query strings/]) expect(p).toMatch(m);
  });

  it('rejects staging sharing a database, bucket or rate-limit namespace with production', () => {
    const c = good();
    c.env!.staging!.hyperdrive = [{ binding: 'HYPERDRIVE', id: 'bbbb2222' }];
    c.env!.staging!.r2_buckets = [{ binding: 'FILES', bucket_name: 'bms-files' }];
    expect(isolationProblems(c)).toEqual(['staging and production use the same Hyperdrive config (and therefore the same database)', 'staging and production share an R2 bucket']);
  });

  it('requires the auth and monitoring secrets on the Worker', () => {
    expect(secretProblems('[{"name":"BETTER_AUTH_SECRET","type":"secret_text"},{"name":"SENTRY_DSN","type":"secret_text"}]', 'staging')).toEqual([]);
    expect(secretProblems('[{"name":"BETTER_AUTH_SECRET","type":"secret_text"}]', 'production')).toEqual(['Secret SENTRY_DSN is not set on the production Worker (wrangler secret put SENTRY_DSN --env production)']);
    expect(secretProblems('not json', 'staging')).toEqual(["Could not read the staging Worker's secrets"]);
  });

  it('requires Hyperdrive to point at the migrated database (Neon pooled and direct hosts are the same endpoint)', () => {
    const out = (host: string, database = 'neondb') => `Config:\n${JSON.stringify({ id: 'h1', caching: { disabled: true }, origin: { host, database, port: 5432 } })}`;
    const url = 'postgres://u:p@ep-cool-1.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
    expect(originProblems('h1', out('ep-cool-1-pooler.ap-southeast-1.aws.neon.tech'), url)).toEqual([]);
    expect(originProblems('h1', out('ep-other-2.ap-southeast-1.aws.neon.tech'), url)[0]).toMatch(/different database than the one migrated/);
    expect(originProblems('h1', out('ep-cool-1.ap-southeast-1.aws.neon.tech', 'other'), url)[0]).toMatch(/uses database "other"/);
  });

  it('detects unapplied migrations from the repository journal', () => {
    const journal = JSON.parse(read('packages/database/migrations/meta/_journal.json'));
    expect(migrationProblems(journal, journal.entries.map((e: any) => ({ created_at: String(e.when) })))).toEqual([]);
    // Leaving out the last two applied migrations names exactly those two (whatever the newest ones are).
    const lastTwo = journal.entries.slice(-2).map((e: any) => e.tag).join(', ');
    expect(migrationProblems(journal, journal.entries.slice(0, -2).map((e: any) => ({ created_at: e.when })))[0]).toContain(lastTwo);
  });

  it('the repository configuration is complete for staging and production, which are isolated', () => {
    const c = parseWrangler(read('apps/api/wrangler.jsonc'));
    expect(isolationProblems(c)).toEqual([]);
    // Real origins and Hyperdrive ids (2026-12-06); both run without R2 for now, declared explicitly.
    expect(configProblems(c, 'production')).toEqual([]);
    expect(configProblems(c, 'staging')).toEqual([]);
    expect(c.env!.production!.vars!.FILE_STORAGE).toBe('disabled');
  });

  it('file storage may be switched off only explicitly', () => {
    const c = good();
    const s = c.env!.staging!;
    s.r2_buckets = [];
    expect(configProblems(c, 'staging')).toEqual(['env.staging has no FILES (R2) binding (or declare vars.FILE_STORAGE = "disabled")']);
    s.vars = { ...s.vars, FILE_STORAGE: 'disabled' };
    expect(configProblems(c, 'staging')).toEqual([]);
    s.r2_buckets = [{ binding: 'FILES', bucket_name: 'bms-files-staging' }];
    expect(configProblems(c, 'staging')).toEqual(['env.staging has a FILES binding but vars.FILE_STORAGE says "disabled"']);
  });

  it('the staging workflow checks Cloudflare before migrating, verifies before deploying, never ships source maps and verifies after deploying', () => {
    const wf = read('.github/workflows/staging.yml');
    const order = ['verify-deployment.ts --env staging --skip-db', 'name: Migrate the staging database', 'verify-deployment.ts --env staging\n', 'Refuse to ship public source maps', 'wrangler deploy --env staging', 'staging-verification.ts --expect-env staging'].map((m) => wf.indexOf(m));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(wf).not.toMatch(/production/i.test(wf) ? /wrangler deploy --env production/ : /$^/);
    expect(wf).toMatch(/SENTRY_RELEASE:\$\{\{ github\.sha \}\}/);
  });
});

