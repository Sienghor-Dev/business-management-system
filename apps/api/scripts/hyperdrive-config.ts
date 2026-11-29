/**
 * Deploy gate for audit finding F-06: the production Hyperdrive configuration must have query
 * caching DISABLED. Hyperdrive caches non-mutating queries for 60 s (+15 s stale) by default and
 * does not invalidate on writes, which would let revoked sessions, deactivated users and changed
 * permissions keep working for over a minute.
 *
 *   pnpm --filter @bms/api exec tsx scripts/hyperdrive-config.ts [--env production]
 *
 * Reads the Hyperdrive id(s) for the environment from wrangler.jsonc, asks Cloudflare for each
 * configuration (`wrangler hyperdrive get`) and exits non-zero unless caching is disabled.
 * Requires CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID, like `wrangler deploy`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLACEHOLDER_ID = /^0+$/;

/** Remove // and /* *\/ comments from JSONC without touching string contents (URLs contain "//"). */
export function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** Hyperdrive ids bound for an environment (top level when `env` is omitted). */
export function hyperdriveIds(wranglerJsonc: string, env?: string): string[] {
  const config = JSON.parse(stripJsonComments(wranglerJsonc)) as { hyperdrive?: { id: string }[]; env?: Record<string, { hyperdrive?: { id: string }[] }> };
  const bindings = env ? config.env?.[env]?.hyperdrive : config.hyperdrive;
  return (bindings ?? []).map((b) => b.id);
}

/** Problems with a Hyperdrive configuration as printed by `wrangler hyperdrive get` (empty = OK). */
export function cachingProblems(id: string, wranglerOutput: string): string[] {
  if (PLACEHOLDER_ID.test(id)) return [`Hyperdrive id "${id}" is a placeholder: create the config with --caching-disabled and put its id in wrangler.jsonc`];
  const start = wranglerOutput.indexOf('{');
  const end = wranglerOutput.lastIndexOf('}');
  if (start < 0 || end < start) return [`Could not read the configuration of Hyperdrive ${id}`];
  let parsed: { caching?: { disabled?: boolean } };
  try {
    parsed = JSON.parse(wranglerOutput.slice(start, end + 1));
  } catch {
    return [`Could not parse the configuration of Hyperdrive ${id}`];
  }
  // Caching is ON unless explicitly disabled.
  if (parsed.caching?.disabled !== true) {
    return [`Hyperdrive ${id} has query caching enabled. Run: wrangler hyperdrive update ${id} --caching-disabled`];
  }
  return [];
}

function main() {
  const envIdx = process.argv.indexOf('--env');
  const env = envIdx > 0 ? process.argv[envIdx + 1] : 'production';
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const ids = hyperdriveIds(readFileSync(join(root, 'wrangler.jsonc'), 'utf8'), env);
  if (!ids.length) {
    console.error(`No Hyperdrive binding for environment "${env}" in wrangler.jsonc`);
    process.exit(1);
  }
  const problems: string[] = [];
  for (const id of ids) {
    if (PLACEHOLDER_ID.test(id)) {
      problems.push(...cachingProblems(id, ''));
      continue;
    }
    const output = execFileSync('pnpm', ['exec', 'wrangler', 'hyperdrive', 'get', id], { cwd: root, encoding: 'utf8' });
    problems.push(...cachingProblems(id, output));
  }
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`);
    process.exit(1);
  }
  process.stdout.write(`Hyperdrive caching disabled for: ${ids.join(', ')}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
