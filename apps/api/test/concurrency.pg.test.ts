/**
 * Concurrency tests against a real PostgreSQL server (PGlite is single-connection
 * and would serialize everything). Uses TEST_DATABASE_URL or the local dev
 * cluster's bms_test database; skipped when no server is reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, seedPlatformCatalog, type DbHandle } from '@bms/database';
import { runMigrations } from '../../../packages/database/src/migrate';
import { createApp } from '../src/app';
import { Client, PASSWORD, TEST_ENV } from './helpers';
import { parseServerTiming } from './server-timing-helpers';
import { RequestTiming } from '../src/shared/server-timing';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:54329/bms_test';
let handle: DbHandle | null = null;
let available = false;

beforeAll(async () => {
  try {
    handle = createDb(url, { max: 12 });
    await handle.db.execute(sql`SELECT 1`);
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await handle.db.execute(sql`CREATE SCHEMA public`);
    await runMigrations(handle.db);
    await seedPlatformCatalog(handle.db);
    available = true;
  } catch (err) {
    console.warn(`Skipping PostgreSQL concurrency tests: ${(err as Error).message}`);
  }
}, 60000);
afterAll(async () => handle?.close());

describe('concurrency (real PostgreSQL)', () => {
  it('never sells more than the available stock under concurrent checkouts', async (t) => {
    if (!available) return t.skip();
    const app = createApp({ db: handle!.db });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Race Owner', email: `race-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Race Shop' });
    owner.orgId = reg.body.data.organization.id;
    const p = (await owner.post('/products', { name: 'Last Units', sku: 'LAST', sellingPrice: '1000', initialStock: '3' })).body.data;

    const attempts = await Promise.all(
      Array.from({ length: 8 }, () => owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })),
    );
    const succeeded = attempts.filter((a) => a.status === 201);
    const rejected = attempts.filter((a) => a.status === 422);
    expect(succeeded).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    expect(rejected.every((r) => r.body.error.code === 'INSUFFICIENT_STOCK')).toBe(true);
    // Gap-free, unique document numbers despite the race.
    expect(new Set(succeeded.map((s) => s.body.data.saleNo))).toEqual(new Set(['SAL-000001', 'SAL-000002', 'SAL-000003']));
    const detail = (await owner.get(`/products/${p.id}`)).body.data;
    expect(detail.balances[0].quantity).toBe('0.000000');
    const ledger = await handle!.db.execute(sql`SELECT sum(quantity)::text AS q FROM inventory_movements WHERE product_id = ${p.id}`);
    expect((ledger as unknown as { q: string }[])[0]!.q).toBe('0.000000');
  });

  it('never sells more promotion units than the limit under concurrent checkouts', async (t) => {
    if (!available) return t.skip();
    const app = createApp({ db: handle!.db });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Promo Race', email: `promo-race-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Promo Race Shop' });
    owner.orgId = reg.body.data.organization.id;
    const p = (await owner.post('/products', { name: 'Deal', sku: 'DEAL', sellingPrice: '1000', initialStock: '50' })).body.data;
    const promo = (await owner.post('/promotions', { name: 'First 3 half price', discountType: 'percent', discountValue: '50', productIds: [p.id], maxTotalUnits: '3' })).body.data;
    // 8 cashiers each sell 1 unit at the same moment, paying enough for either price.
    const results = await Promise.all(Array.from({ length: 8 }, () => owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] })));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const discounted = results.filter((r) => r.body.data.lines[0].promotionId === promo.id);
    expect(discounted.length).toBe(3);
    expect(results.filter((r) => Number(r.body.data.total) === 500).length).toBe(3);
    expect(Number((await owner.get(`/promotions/${promo.id}`)).body.data.unitsUsed)).toBe(3);
  });

  it('serializes concurrent receipts and sales on the same balance without lost updates', async (t) => {
    if (!available) return t.skip();
    const app = createApp({ db: handle!.db });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Busy Owner', email: `busy-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Busy Shop' });
    owner.orgId = reg.body.data.organization.id;
    const p = (await owner.post('/products', { name: 'Busy', sku: 'BUSY', sellingPrice: '100', initialStock: '100' })).body.data;
    const ops = [
      ...Array.from({ length: 10 }, () => owner.post('/stock/operations', { type: 'receipt', reason: 'delivery', lines: [{ productId: p.id, quantity: '2' }] })),
      ...Array.from({ length: 10 }, () => owner.post('/sales', { lines: [{ productId: p.id, quantity: '3' }], payments: [{ method: 'cash', amount: '300' }] })),
    ];
    const results = await Promise.all(ops);
    expect(results.every((r) => r.status === 201)).toBe(true);
    const detail = (await owner.get(`/products/${p.id}`)).body.data;
    expect(detail.balances[0].quantity).toBe('90.000000'); // 100 + 20 - 30
  });

  // Audit F-09 (promoted from apps/api/audit/idempotency.pg.audit.test.ts).
  it('concurrent retries with the same Idempotency-Key create one sale and all get it back (no 409)', async (t) => {
    if (!available) return t.skip();
    const app = createApp({ db: handle!.db });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Idem', email: `idem-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Idem Shop' });
    owner.orgId = reg.body.data.organization.id;
    await owner.post('/subscription/trials', { planCode: 'pro' });
    const p = (await owner.post('/products', { name: 'Item', sku: 'IT', sellingPrice: '1000', initialStock: '10' })).body.data;
    const res = await Promise.all(Array.from({ length: 6 }, () => owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] }, { 'idempotency-key': 'retry-abc' })));
    const [{ n }] = (await handle!.db.execute(sql`SELECT count(*)::int AS n FROM sales WHERE organization_id = ${owner.orgId}`)) as unknown as [{ n: number }];
    const [{ q }] = (await handle!.db.execute(sql`SELECT quantity::text AS q FROM inventory_balances WHERE product_id = ${p.id}`)) as unknown as [{ q: string }];
    const [{ j }] = (await handle!.db.execute(sql`SELECT count(*)::int AS j FROM journal_entries WHERE organization_id = ${owner.orgId} AND source_type = 'sale'`)) as unknown as [{ j: number }];
    expect({ n, q, j }).toEqual({ n: 1, q: '9.000000', j: 1 });
    expect(res.map((r) => r.status).sort(), JSON.stringify(res.map((r) => r.body))).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(res.map((r) => r.body.data.id)).size).toBe(1);
  });
});

/**
 * Server-Timing database timing through the real driver path: the app creates its own postgres.js
 * client per request (as on Workers with Hyperdrive) instead of an injected test database.
 */
describe('Server-Timing db-wait timing (real PostgreSQL, per-request client)', () => {
  /** createApp() without deps.db: the database middleware connects with DATABASE_URL per request. */
  const realApp = () => {
    const app = createApp();
    return { request: (path: string, init: RequestInit) => app.request(path, init, { ...TEST_ENV, DATABASE_URL: url }) } as unknown as ReturnType<typeof createApp>;
  };

  it('times queries, including inside transactions and failed ones; each collector counts only its own queries', async (t) => {
    if (!available) return t.skip();
    // Two collectors, two clients, queried concurrently (as two requests would be): no shared count.
    const a = new RequestTiming();
    const b = new RequestTiming();
    const ha = createDb(url, { onQuery: a.queryStarted });
    const hb = createDb(url, { onQuery: b.queryStarted });
    try {
      await Promise.all([
        ...Array.from({ length: 5 }, () => ha.db.execute(sql`SELECT pg_sleep(0.005)`)),
        ...Array.from({ length: 3 }, () => hb.db.execute(sql`SELECT 1`)),
        // Queries inside a transaction go through the transaction-scoped client and are timed too.
        hb.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT 1`);
          await tx.execute(sql`SELECT 2`);
        }),
      ]);
      await expect(ha.db.execute(sql`SELECT * FROM no_such_table`)).rejects.toThrow(); // failed query: still settles
      expect(a.queryCount).toBe(6);
      expect(b.queryCount).toBe(5);
      const ma = parseServerTiming(a.header());
      expect(ma['db-wait']!.dur).toBeGreaterThan(0);
      expect(ma['db-wait']!.dur).toBeLessThanOrEqual(ma.io!.dur);
      expect(a.header()).not.toMatch(/quer/i);
    } finally {
      await Promise.all([ha.close(), hb.close()]);
    }
  });

  it('API responses: db-wait on DB routes, none without queries, tenant on /me/context; concurrent requests stay separate', async (t) => {
    if (!available) return t.skip();
    const app = realApp();
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Timing Owner', email: `timing-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Timing Shop' });
    expect(reg.status).toBe(201);
    expect(reg.headers.get('server-timing')).toBeNull(); // authentication endpoint (F-03)
    owner.orgId = reg.body.data.organization.id;

    const created = await owner.post('/products', { name: 'Timed', sku: `T-${Date.now()}`, sellingPrice: '1000', initialStock: '2' });
    expect(created.status).toBe(201);
    expect(parseServerTiming(created.headers.get('server-timing'))['db-wait']).toBeDefined();

    const context = await owner.get('/me/context');
    expect(context.status).toBe(200);
    const mc = parseServerTiming(context.headers.get('server-timing'));
    expect(mc.tenant!.dur).toBeGreaterThan(0); // F-04: its tenant queries are now inside a stage
    expect(mc.tenant!.dur).toBeLessThanOrEqual(mc.io!.dur);
    expect(mc['db-wait']!.dur).toBeGreaterThan(0);

    const anon = new Client(app);
    const results = await Promise.all(Array.from({ length: 16 }, (_, i) => (i % 2 ? anon.get('/health') : owner.get('/products'))));
    results.forEach((r, i) => {
      expect(r.status).toBe(200);
      const value = r.headers.get('server-timing')!;
      expect(value).not.toMatch(/quer/i);
      const m = parseServerTiming(value);
      if (i % 2) {
        // /health without a session cookie sends no query: no db-wait entry, even while other requests query.
        expect(m['db-wait'], `health #${i}: ${value}`).toBeUndefined();
      } else {
        expect(m.tenant).toBeDefined();
        expect(m['db-wait']!.dur).toBeGreaterThan(0);
        expect(m['db-wait']!.dur).toBeLessThanOrEqual(m.io!.dur);
        expect(r.body.data.some((p: { name: string }) => p.name === 'Timed')).toBe(true);
      }
    });

    // Failed queries are still timed and the error response is unchanged.
    const dup = await owner.post('/products', { name: 'Timed again', sku: created.body.data.sku, sellingPrice: '1000' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');
    expect(parseServerTiming(dup.headers.get('server-timing'))['db-wait']).toBeDefined();
  });

  it('F-03 with the real driver: sign-in and password reset for registered vs unknown email expose no Server-Timing', async (t) => {
    if (!available) return t.skip();
    const app = realApp();
    const email = `oracle-${Date.now()}@example.com`;
    expect((await new Client(app).post('/registration', { name: 'Oracle', email, password: PASSWORD, businessName: 'Oracle Shop' })).status).toBe(201);
    const unknown = `nobody-${Date.now()}@example.com`;
    for (const [path, body] of [
      ['/auth/sign-in/email', (e: string) => ({ email: e, password: 'wrong-password-123' })],
      ['/auth/request-password-reset', (e: string) => ({ email: e, redirectTo: `${TEST_ENV.APP_URL}/reset-password` })],
    ] as const) {
      const registered = await new Client(app).post(path, body(email));
      const missing = await new Client(app).post(path, body(unknown));
      expect(registered.status, path).toBe(missing.status);
      expect(registered.body, path).toEqual(missing.body);
      expect(registered.headers.get('server-timing'), path).toBeNull();
      expect(missing.headers.get('server-timing'), path).toBeNull();
      expect([...registered.headers.keys()].sort(), path).toEqual([...missing.headers.keys()].sort());
    }
  });
});
