import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testing';
import { seedPlatformCatalog } from './platform';
import { plans, features } from '../schema';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => t.close());

describe('platform seed', () => {
  it('is idempotent', async () => {
    await seedPlatformCatalog(t.db);
    await seedPlatformCatalog(t.db);
    const p = await t.db.select().from(plans);
    expect(p.filter((x) => x.isDefault)).toHaveLength(1);
    const f = await t.db.select().from(features);
    expect(new Set(f.map((x) => x.code)).size).toBe(f.length);
  });

  it('blocks mutation of append-only ledgers', async () => {
    await expect(t.db.execute(sql`DELETE FROM audit_logs`)).resolves.toBeDefined(); // no rows → trigger not fired
    await t.db.execute(sql`INSERT INTO audit_logs (action, entity_type, summary) VALUES ('test', 'test', 'x')`);
    const err = (await t.db.execute(sql`DELETE FROM audit_logs`).then(() => null, (e: unknown) => e)) as (Error & { cause?: Error }) | null;
    expect(String(err?.cause?.message ?? err)).toMatch(/append-only/);
  });
});
