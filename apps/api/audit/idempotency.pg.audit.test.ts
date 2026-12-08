// Real PostgreSQL (local bms_test cluster, same as test/concurrency.pg.test.ts — it is reset).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, seedPlatformCatalog, type DbHandle } from '@bms/database';
import { runMigrations } from '../../../packages/database/src/migrate';
import { createApp } from '../src/app';
import { Client, PASSWORD } from '../test/helpers';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:54329/bms_test';
let handle: DbHandle;
beforeAll(async () => {
  handle = createDb(url, { max: 12 });
  await handle.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await handle.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await handle.db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(handle.db);
  await seedPlatformCatalog(handle.db);
}, 60000);
afterAll(async () => handle?.close());

describe('AUD-SAL duplicate checkout retries (real PostgreSQL)', () => {
  it('5 concurrent POST /sales with the same Idempotency-Key create exactly one sale and every response is a success', async () => {
    const app = createApp({ db: handle.db });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'Idem', email: `idem-${Date.now()}@example.com`, password: PASSWORD, businessName: 'Idem Shop' });
    owner.orgId = reg.body.data.organization.id;
    await owner.post('/subscription/trials', { planCode: 'business' });
    const p = (await owner.post('/products', { name: 'Item', sku: 'IT', sellingPrice: '1000', initialStock: '10' })).body.data;
    const res = await Promise.all(Array.from({ length: 5 }, () => owner.post('/sales', { lines: [{ productId: p.id, quantity: '1' }], payments: [{ method: 'cash', amount: '1000' }] }, { 'idempotency-key': 'retry-abc' })));
    const statuses = res.map((r) => r.status).sort();
    const [{ n }] = (await handle.db.execute(sql`SELECT count(*)::int AS n FROM sales WHERE organization_id = ${owner.orgId}`)) as unknown as { n: number }[];
    const [{ q }] = (await handle.db.execute(sql`SELECT quantity::text AS q FROM inventory_balances WHERE product_id = ${p.id}`)) as unknown as { q: string }[];
    expect(n).toBe(1);
    expect(q).toBe('9.000000');
    // A retry must get the original sale back (200/201), not an error the POS would show as a failed sale.
    expect(statuses.every((s) => s === 200 || s === 201), JSON.stringify(statuses)).toBe(true);
  });
});
