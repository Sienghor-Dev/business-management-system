/**
 * Build per-endpoint response schemas for the OpenAPI document from responses
 * recorded while running the API test suite:
 *
 *   pnpm --filter @bms/api openapi:responses
 *
 * Writes src/shared/openapi-responses.generated.json (schemas only, no data).
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app';
import { inferSchema, mergeSchemas, type Schema } from '../src/shared/openapi-infer';

const dir = process.argv[2] ?? '.openapi-capture';
const app = createApp();
const routes = (app.routes as { method: string; path: string }[]).filter((r) => r.method !== 'ALL' && !r.path.includes('*'));
const patterns = [...new Map(routes.map((r) => [`${r.method} ${r.path}`, r])).values()].map((r) => ({
  key: `${r.method} ${r.path}`,
  method: r.method,
  params: (r.path.match(/:/g) ?? []).length,
  re: new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+')}$`),
}));

const schemas = new Map<string, Map<number, Schema>>();
let lines = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line) continue;
    lines++;
    const { method, path, status, body } = JSON.parse(line) as { method: string; path: string; status: number; body: unknown };
    // Prefer the most specific route (fewest path parameters) when several match.
    const match = patterns.filter((p) => p.method === method && p.re.test(path)).sort((a, b) => a.params - b.params)[0];
    if (!match) continue;
    const byStatus = schemas.get(match.key) ?? new Map<number, Schema>();
    const s = inferSchema(body);
    byStatus.set(status, byStatus.has(status) ? mergeSchemas(byStatus.get(status)!, s) : s);
    schemas.set(match.key, byStatus);
  }
}
const out = Object.fromEntries([...schemas].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Object.fromEntries([...v].sort(([a], [b]) => a - b))]));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/shared/openapi-responses.generated.json'), `${JSON.stringify(out)}\n`);
rmSync(dir, { recursive: true, force: true });
console.log(`${lines} responses → schemas for ${schemas.size} of ${patterns.length} operations`);
