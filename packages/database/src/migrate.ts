import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Database } from './client';

export const MIGRATIONS_FOLDER = decodeURIComponent(new URL('../migrations', import.meta.url).pathname);

export async function runMigrations(db: Database): Promise<void> {
  await migratePostgres(db as unknown as PostgresJsDatabase<Record<string, never>>, { migrationsFolder: MIGRATIONS_FOLDER });
}
