/**
 * Pre-deploy gate for staging and production (Phase 8; audit F-06, F-18).
 *
 *   pnpm --filter @bms/api exec tsx scripts/verify-deployment.ts --env staging [--skip-db]
 *
 * Fails (exit 1) unless ALL of these hold for the environment:
 *   1. wrangler.jsonc: ENVIRONMENT matches, APP_URL is a real https origin, every binding exists
 *      (HYPERDRIVE, FILES, both rate limiters, version metadata), nodejs_compat, observability + Issues on.
 *   2. Isolation: staging and production share no Hyperdrive config, R2 bucket or rate-limit namespace.
 *   3. Secrets set on the Worker: BETTER_AUTH_SECRET and SENTRY_DSN (`wrangler secret list`).
 *   4. Hyperdrive, as Cloudflare actually has it (`wrangler hyperdrive get`): query caching DISABLED,
 *      and its origin is the same database host/name as DATABASE_URL (the one migrations ran against).
 *   5. DATABASE_URL: connects, and every migration in packages/database/migrations is applied.
 *
 * Local PostgreSQL tests do not prove any of this; this script must run against Cloudflare and Neon.
 * Requires CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and DATABASE_URL (direct, unpooled Neon URL).
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachingProblems, stripJsonComments } from './hyperdrive-config';

export type DeployEnv = 'staging' | 'production';
const PLACEHOLDER_ID = /^0+$/;
export const REQUIRED_SECRETS = ['BETTER_AUTH_SECRET', 'SENTRY_DSN'] as const;

interface EnvConfig {
  vars?: Record<string, string>;
  hyperdrive?: { binding: string; id: string }[];
  r2_buckets?: { binding: string; bucket_name: string }[];
  ratelimits?: { name: string; namespace_id: string }[];
  version_metadata?: { binding: string };
  observability?: { enabled?: boolean; issues?: { enabled?: boolean }; redact_query_string?: boolean };
  triggers?: { crons?: string[] };
}
interface WranglerConfig extends EnvConfig {
  compatibility_flags?: string[];
  env?: Record<string, EnvConfig>;
}

export const parseWrangler = (jsonc: string) => JSON.parse(stripJsonComments(jsonc)) as WranglerConfig;

/** Problems with one environment's configuration in wrangler.jsonc (empty = OK). */
export function configProblems(config: WranglerConfig, env: DeployEnv): string[] {
  const e = config.env?.[env];
  if (!e) return [`wrangler.jsonc has no env.${env}`];
  const p: string[] = [];
  if (e.vars?.ENVIRONMENT !== env) p.push(`env.${env}.vars.ENVIRONMENT must be "${env}"`);
  const url = e.vars?.APP_URL ?? '';
  if (!/^https:\/\/[^/]+$/.test(url) || /example\.com/.test(url)) p.push(`env.${env}.vars.APP_URL must be the real https origin (now "${url}")`);
  const hd = e.hyperdrive?.find((h) => h.binding === 'HYPERDRIVE');
  if (!hd) p.push(`env.${env} has no HYPERDRIVE binding`);
  else if (PLACEHOLDER_ID.test(hd.id)) p.push(`env.${env} Hyperdrive id is a placeholder: create it with --caching-disabled and set the id`);
  // File storage may be switched off only explicitly (no R2 on the account yet); a forgotten binding still fails.
  const filesOff = e.vars?.FILE_STORAGE === 'disabled';
  const hasFiles = e.r2_buckets?.some((b) => b.binding === 'FILES');
  if (!hasFiles && !filesOff) p.push(`env.${env} has no FILES (R2) binding (or declare vars.FILE_STORAGE = "disabled")`);
  if (hasFiles && filesOff) p.push(`env.${env} has a FILES binding but vars.FILE_STORAGE says "disabled"`);
  for (const rl of ['AUTH_RATE_LIMITER', 'API_RATE_LIMITER']) if (!e.ratelimits?.some((r) => r.name === rl)) p.push(`env.${env} has no ${rl} binding`);
  if (e.version_metadata?.binding !== 'CF_VERSION_METADATA') p.push(`env.${env} has no CF_VERSION_METADATA (version metadata) binding`);
  if (!e.observability?.enabled || !e.observability.issues?.enabled) p.push(`env.${env} must enable observability and Workers Issues`);
  if (!e.observability?.redact_query_string) p.push(`env.${env} must redact query strings in Workers logs`);
  if (!e.triggers?.crons?.length) p.push(`env.${env} has no cron trigger (subscription transitions, recurring expenses)`);
  if (!config.compatibility_flags?.includes('nodejs_compat')) p.push('nodejs_compat compatibility flag is required (postgres.js, Better Auth)');
  return p;
}

/** Staging must not share data-bearing or quota-bearing resources with production. */
export function isolationProblems(config: WranglerConfig): string[] {
  const s = config.env?.staging, pr = config.env?.production;
  if (!s || !pr) return [];
  const p: string[] = [];
  const ids = (e: EnvConfig) => (e.hyperdrive ?? []).map((h) => h.id).filter((id) => !PLACEHOLDER_ID.test(id));
  if (ids(s).some((id) => ids(pr).includes(id))) p.push('staging and production use the same Hyperdrive config (and therefore the same database)');
  const buckets = (e: EnvConfig) => (e.r2_buckets ?? []).map((b) => b.bucket_name);
  if (buckets(s).some((b) => buckets(pr).includes(b))) p.push('staging and production share an R2 bucket');
  const ns = (e: EnvConfig) => (e.ratelimits ?? []).map((r) => r.namespace_id);
  if (ns(s).some((n) => ns(pr).includes(n))) p.push('staging and production share a rate-limit namespace');
  return p;
}

/** `wrangler secret list --format json` output → missing required secrets. */
export function secretProblems(listJson: string, env: DeployEnv): string[] {
  let names: string[];
  try {
    names = (JSON.parse(listJson) as { name: string }[]).map((s) => s.name);
  } catch {
    return [`Could not read the ${env} Worker's secrets`];
  }
  return REQUIRED_SECRETS.filter((s) => !names.includes(s)).map((s) => `Secret ${s} is not set on the ${env} Worker (wrangler secret put ${s} --env ${env})`);
}

/** Hyperdrive origin must be the database DATABASE_URL points at (Neon pooled/unpooled hosts are equivalent). */
export function originProblems(id: string, wranglerOutput: string, databaseUrl: string): string[] {
  const start = wranglerOutput.indexOf('{'), end = wranglerOutput.lastIndexOf('}');
  let origin: { host?: string; database?: string } | undefined;
  try {
    origin = (JSON.parse(wranglerOutput.slice(start, end + 1)) as { origin?: { host?: string; database?: string } }).origin;
  } catch {
    return [`Could not read the origin of Hyperdrive ${id}`];
  }
  const url = new URL(databaseUrl);
  const norm = (h: string) => h.toLowerCase().replace('-pooler.', '.');
  const p: string[] = [];
  if (!origin?.host || norm(origin.host) !== norm(url.hostname)) p.push(`Hyperdrive ${id} points at ${origin?.host ?? 'unknown host'}, but DATABASE_URL is ${url.hostname}: the Worker would use a different database than the one migrated`);
  if (origin?.database && origin.database !== url.pathname.slice(1)) p.push(`Hyperdrive ${id} uses database "${origin.database}", DATABASE_URL uses "${url.pathname.slice(1)}"`);
  return p;
}

/** Applied migrations (drizzle.__drizzle_migrations created_at) vs the repository journal. */
export function migrationProblems(journal: { entries: { tag: string; when: number }[] }, applied: { created_at: string | number }[]): string[] {
  const appliedWhen = new Set(applied.map((a) => Number(a.created_at)));
  const pending = journal.entries.filter((e) => !appliedWhen.has(e.when)).map((e) => e.tag);
  return pending.length ? [`Migrations not applied: ${pending.join(', ')}`] : [];
}

async function main() {
  const envIdx = process.argv.indexOf('--env');
  const env = (envIdx > 0 ? process.argv[envIdx + 1] : '') as DeployEnv;
  if (env !== 'staging' && env !== 'production') {
    console.error('Usage: verify-deployment.ts --env staging|production [--skip-db]');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const config = parseWrangler(readFileSync(join(root, 'wrangler.jsonc'), 'utf8'));
  const results: { check: string; problems: string[] }[] = [];
  const run = async (check: string, fn: () => Promise<string[]> | string[]) => {
    try {
      results.push({ check, problems: await fn() });
    } catch (err) {
      results.push({ check, problems: [`${check} failed: ${(err as Error).message.split('\n')[0]}`] });
    }
  };
  const wrangler = (...args: string[]) => execFileSync('pnpm', ['exec', 'wrangler', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const databaseUrl = process.env.DATABASE_URL;

  await run('Configuration and bindings', () => configProblems(config, env));
  await run('Isolation from the other environment', () => isolationProblems(config));
  await run('Worker secrets', () => secretProblems(wrangler('secret', 'list', '--env', env, '--format', 'json'), env));
  await run('Hyperdrive caching disabled and origin', () => {
    const ids = (config.env?.[env]?.hyperdrive ?? []).map((h) => h.id);
    return ids.flatMap((id) => {
      if (PLACEHOLDER_ID.test(id)) return cachingProblems(id, '');
      const out = wrangler('hyperdrive', 'get', id);
      return [...cachingProblems(id, out), ...(databaseUrl ? originProblems(id, out, databaseUrl) : ['DATABASE_URL is not set: cannot compare the Hyperdrive origin'])];
    });
  });
  if (!process.argv.includes('--skip-db')) {
    await run('Database connectivity and migrations', async () => {
      if (!databaseUrl) return ['DATABASE_URL is not set'];
      const { default: postgres } = await import('postgres');
      const sql = postgres(databaseUrl, { max: 1, connect_timeout: 15, onnotice: () => {} });
      try {
        await sql`SELECT 1`;
        const applied = await sql<{ created_at: string }[]>`SELECT created_at FROM drizzle.__drizzle_migrations`;
        const journal = JSON.parse(readFileSync(join(root, '../../packages/database/migrations/meta/_journal.json'), 'utf8'));
        return migrationProblems(journal, applied);
      } finally {
        await sql.end({ timeout: 5 });
      }
    });
  }

  const failed = results.filter((r) => r.problems.length);
  const lines = [`## Deployment verification — ${env}`, '', '| Check | Result |', '|---|---|', ...results.map((r) => `| ${r.check} | ${r.problems.length ? `❌ ${r.problems.join('<br>')}` : '✅'} |`)];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.stdout.write(`${lines.join('\n')}\n`);
  for (const r of failed) for (const p of r.problems) console.error(`::error::${p}`);
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
