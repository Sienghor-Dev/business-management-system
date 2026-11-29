/**
 * Regression test for audit finding F-06: production must use Hyperdrive with query caching
 * disabled, and the deploy job must refuse to deploy otherwise. The Cloudflare side cannot run
 * here; this pins the gate's logic and its wiring into CI and the deployment guide.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cachingProblems, hyperdriveIds, stripJsonComments } from '../scripts/hyperdrive-config';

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
    const gate = ci.indexOf('scripts/hyperdrive-config.ts --env production');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(ci.indexOf('wrangler deploy --env production'));
    const guide = read('docs/deployment-guide.md');
    expect(guide).toMatch(/wrangler hyperdrive create bms-db [^\n]*--caching-disabled/);
  });

  it('F-18: the deploy job rejects the placeholder APP_URL before migrating or deploying', () => {
    const ci = read('.github/workflows/ci.yml');
    const guard = ci.indexOf("grep -q 'app.example.com' apps/api/wrangler.jsonc");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(ci.indexOf('name: Migrate production database'));
    // The repository still carries the placeholder, so a deploy today would (correctly) be refused.
    expect(read('apps/api/wrangler.jsonc')).toContain('app.example.com');
  });
});
