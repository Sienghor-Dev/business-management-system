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
import { Client, PASSWORD } from './helpers';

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
    await owner.post('/subscription/trials', { planCode: 'business' });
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
