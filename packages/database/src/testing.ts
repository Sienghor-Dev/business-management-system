import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema';
import type { Database } from './client';
import { MIGRATIONS_FOLDER } from './migrate';
import { seedPlatformCatalog } from './seed/platform';

export interface TestDatabase {
  db: Database;
  close: () => Promise<void>;
}

/**
 * In-process PostgreSQL (PGlite) with all migrations and the platform catalog
 * applied. Real Postgres semantics (constraints, triggers, transactions), no server.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const client = new PGlite();
  const db = drizzle({ client, schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await seedPlatformCatalog(db as unknown as Database);
  return { db: db as unknown as Database, close: () => client.close() };
}
