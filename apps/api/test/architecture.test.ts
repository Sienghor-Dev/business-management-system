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
   * Relative imports of a source file: specifier, resolved file and whether it survives compilation.
   * A dynamic import('./x') with a literal path is a runtime (value) import too, so the cycle checks follow it.
   */
  const importsOf = (f: string) =>
    [...readFileSync(f, 'utf8').matchAll(/^\s*(import|export)\s+(type\s+)?[^;]*?\bfrom\s+'(\.[^']+)'|\bimport\(\s*'(\.[^']+)'\s*\)/gm)].map(([, , typeOnly, staticSpec, dynamicSpec]) => {
      const spec = staticSpec ?? dynamicSpec;
      const base = join(f, '..', spec!);
      const target = [`${base}.ts`, join(base, 'index.ts'), base].find((p) => { try { return statSync(p).isFile(); } catch { return false; } }) ?? `${base}.ts`;
      return { spec: spec!, target, typeOnly: !!typeOnly, dynamic: !!dynamicSpec };
    });
  const moduleOf = (f: string) => {
    const parts = relative(join(src, 'modules'), f).split('/');
    return parts[0] === '..' || parts.length < 2 ? null : parts[0]!; // null = shared code or the composition root
  };

  /** Tarjan's strongly connected components; returns every component with more than one node. */
  const cyclesOf = (graph: Map<string, Set<string>>) => {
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
        if (comp.length > 1 || graph.get(v)?.has(v)) cycles.push(comp.sort());
      }
    };
    for (const v of graph.keys()) if (!index.has(v)) visit(v);
    return cycles;
  };

  /**
   * Module dependency cycles (audit F-16). Business modules may depend on Finance, never the reverse,
   * and the platform core (identity, tenancy, access control, subscriptions) is acyclic since the
   * Phase 8 onboarding refactor: cross-module wiring goes through the composition root
   * (modules/app wiring, modules/routes.ts, modules/integrations.ts). Type-only imports count here.
   */
  it('modules have no import cycles', () => {
    const graph = new Map<string, Set<string>>();
    for (const f of files(join(src, 'modules'))) {
      const from = moduleOf(f);
      if (!from) continue;
      for (const { target } of importsOf(f)) {
        const to = moduleOf(target);
        if (to && to !== from) graph.set(from, (graph.get(from) ?? new Set()).add(to));
      }
    }
    expect(cyclesOf(graph)).toEqual([]);
    // Finance in particular depends on no module that depends on it.
    expect([...(graph.get('finance') ?? [])].filter((m) => graph.get(m)?.has('finance'))).toEqual([]);
  });

  /**
   * Runtime circular dependencies: a cycle of value imports between FILES (anywhere under src/) means
   * module initialisation order matters and a binding can be undefined when first used. Type-only
   * imports are erased by the compiler and cannot form a runtime cycle, so they are ignored here.
   */
  it('source files have no runtime (value-import) cycles', () => {
    const graph = new Map<string, Set<string>>();
    for (const f of files(src)) {
      for (const { target, typeOnly } of importsOf(f)) {
        if (typeOnly || target.endsWith('.json')) continue;
        graph.set(relative(src, f), (graph.get(relative(src, f)) ?? new Set()).add(relative(src, target)));
      }
    }
    expect(graph.size).toBeGreaterThan(100);
    expect(cyclesOf(graph)).toEqual([]);
  });

  /**
   * Allowed lazy imports, each with its reason. Every other dynamic import fails here. The allowed ones
   * use a literal relative path, which importsOf() resolves, so the cycle checks above still see them.
   */
  const LAZY_IMPORTS: Record<string, string[]> = {
    // Performance (2026-12-13): pdf-lib, fontkit and the embedded Khmer fonts load on the first PDF, not at Worker startup.
    'shared/pdf/respond.ts': ["import('./pdf-report')"],
  };
  it('no lazy/dynamic imports hide a dependency from these checks', () => {
    const offenders = files(src).flatMap((f) => {
      const code = readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
      const allowed = LAZY_IMPORTS[relative(src, f)] ?? [];
      return [...code.matchAll(/\bimport\s*\([^)]*\)/g)].map(([m]) => m).filter((m) => !allowed.includes(m)).map((m) => `${relative(src, f)}: ${m}`);
    });
    expect(offenders).toEqual([]);
    // The allowed ones resolve to real files, i.e. the cycle checks follow them.
    for (const f of Object.keys(LAZY_IMPORTS)) {
      const dynamic = importsOf(join(src, f)).filter((i) => i.dynamic);
      expect(dynamic.length, f).toBe(LAZY_IMPORTS[f]!.length);
      for (const i of dynamic) {
        expect(LAZY_IMPORTS[f]).toContain(`import('${i.spec}')`);
        expect(statSync(i.target).isFile(), i.target).toBe(true);
      }
    }
  });

  /**
   * Platform-core boundaries (audit F-16): identity, tenancy, access control and subscriptions use each
   * other only through application services, ports and domain code — never another module's
   * infrastructure. Onboarding orchestrates through ports and imports no other module at all.
   */
  it('platform-core modules do not import each other\'s internals; onboarding depends only on ports', () => {
    const CORE = new Set(['identity', 'tenancy', 'access-control', 'subscriptions', 'onboarding']);
    const violations: string[] = [];
    for (const f of files(join(src, 'modules'))) {
      const from = moduleOf(f);
      if (!from || !CORE.has(from)) continue;
      for (const { spec, target } of importsOf(f)) {
        const to = moduleOf(target);
        if (!to || to === from) continue;
        const layer = relative(join(src, 'modules', to), target).split('/')[0];
        if (from === 'onboarding') violations.push(`${relative(src, f)} → ${spec}`);
        else if (CORE.has(to) && layer !== 'application' && layer !== 'domain') violations.push(`${relative(src, f)} → ${spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('tenant repositories are constructed with an organization id', () => {
    const repos = files(join(src, 'modules')).filter((f) => f.includes('/infrastructure/') && /extends TenantRepository/.test(readFileSync(f, 'utf8')));
    expect(repos.length).toBeGreaterThan(20);
  });
});
