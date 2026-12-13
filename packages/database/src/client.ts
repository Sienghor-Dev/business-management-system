import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import * as schema from './schema';
import { timedClient, type QueryTimer } from './query-timing';

export type Schema = typeof schema;
/** Any Drizzle PostgreSQL database (postgres-js in production, PGlite in tests). */
export type Database = PgDatabase<PgQueryResultHKT, Schema>;
export type Transaction = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
/** A database handle or an open transaction — repositories accept either. */
export type DbExecutor = Database | Transaction;

export interface DbHandle {
  db: Database;
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  /** Max pool size. Workers + Hyperdrive: keep small (Hyperdrive pools upstream). */
  max?: number;
  /**
   * Optional timing hook (Server-Timing): called when a query starts executing; the function it
   * returns is called once when that query settles (result or error). Observes only: queries,
   * transactions and results are untouched. See ./query-timing.
   */
  onQuery?: QueryTimer;
}

export function createDb(connectionString: string, options: CreateDbOptions = {}): DbHandle {
  const client = postgres(connectionString, {
    max: options.max ?? 5,
    // Hyperdrive caches type information; skipping the type fetch saves a round trip.
    fetch_types: false,
    prepare: true,
    onnotice: () => {},
  });
  const db = drizzle({ client: options.onQuery ? timedClient(client, options.onQuery) : client, schema, casing: 'snake_case' }) as unknown as Database;
  return { db, close: () => client.end({ timeout: 5 }) };
}

export { schema };
export type { QueryTimer } from './query-timing';
