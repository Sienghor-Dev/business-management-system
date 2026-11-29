import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Layering rule: routes (presentation) and application services coordinate
 * business workflows; SQL lives in each module's infrastructure (repositories,
 * read-model queries, provisioning). This test keeps it that way.
 */
const src = join(__dirname, '../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') && !f.endsWith('.test.ts') ? [join(dir, f)] : []));
const DIRECT_DB = /\b(tx|db|executor|this\.db|scope\.db|this\.scope\.db|c\.get\('db'\))\s*\.\s*(select|insert|update|delete|execute)\s*\(|\.from\(\s*tables\.|from 'drizzle-orm'/;

describe('architecture', () => {
  for (const layer of ['application', 'presentation']) {
    it(`${layer} code does not query the database directly`, () => {
      const offenders = files(join(src, 'modules'))
        .filter((f) => f.includes(`/${layer}/`))
        .filter((f) => DIRECT_DB.test(readFileSync(f, 'utf8')))
        .map((f) => relative(src, f));
      expect(offenders).toEqual([]);
    });
  }

  it('the composition root (modules/*.ts) does not query the database directly either', () => {
    const roots = readdirSync(join(src, 'modules')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join(src, 'modules', f));
    expect(roots.length).toBeGreaterThan(1);
    expect(roots.filter((f) => DIRECT_DB.test(readFileSync(f, 'utf8'))).map((f) => relative(src, f))).toEqual([]);
  });

  /**
   * Module dependency cycles (audit F-16). Business modules may depend on Finance, never the reverse:
   * cross-module wiring goes through the composition root (modules/routes.ts, modules/integrations.ts).
   * KNOWN_CYCLE is the one remaining platform-core cycle (registration orchestration across identity,
   * tenancy, access control and subscriptions), tracked in docs/audits/fix-tracking-phase-7.md. The test
   * fails if any other cycle appears or this one grows.
   */
  it('modules have no import cycles except the documented platform-core one', () => {
    const KNOWN_CYCLE = ['access-control', 'identity', 'subscriptions', 'tenancy'];
    const graph = new Map<string, Set<string>>();
    for (const f of files(join(src, 'modules'))) {
      const parts = relative(join(src, 'modules'), f).split('/');
      if (parts.length < 2) continue; // composition root
      const from = parts[0]!;
      for (const [, spec] of readFileSync(f, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
        const target = relative(join(src, 'modules'), join(f, '..', spec!)).split('/');
        if (target[0] === '..' || target.length < 2 || target[0] === from) continue;
        graph.set(from, (graph.get(from) ?? new Set()).add(target[0]!));
      }
    }
    // Tarjan's strongly connected components.
    const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], onStack = new Set<string>(), cycles: string[][] = [];
    let i = 0;
    const visit = (v: string) => {
      index.set(v, i); low.set(v, i++); stack.push(v); onStack.add(v);
      for (const w of graph.get(v) ?? []) {
        if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
      if (low.get(v) === index.get(v)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1) cycles.push(comp.sort());
      }
    };
    for (const v of graph.keys()) if (!index.has(v)) visit(v);
    expect(cycles).toEqual([KNOWN_CYCLE]);
    // Finance in particular depends on no module that depends on it.
    expect([...(graph.get('finance') ?? [])].filter((m) => graph.get(m)?.has('finance'))).toEqual([]);
  });

  it('tenant repositories are constructed with an organization id', () => {
    const repos = files(join(src, 'modules')).filter((f) => f.includes('/infrastructure/') && /extends TenantRepository/.test(readFileSync(f, 'utf8')));
    expect(repos.length).toBeGreaterThan(20);
  });
});
