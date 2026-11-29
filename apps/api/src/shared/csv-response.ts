import type { Context } from 'hono';
import type { AppEnv } from '../config/env';
import { toCsv } from '../modules/products/domain/csv';
import { ok } from './response';

/** Respond with JSON or with a CSV download of the same rows. */
export function respondRows(c: Context<AppEnv>, name: string, format: 'json' | 'csv', rows: Record<string, unknown>[], meta?: Record<string, unknown>) {
  if (format === 'csv') {
    const headers = rows.length ? Object.keys(rows[0]!) : ['no_data'];
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${name}.csv"`);
    return c.body(toCsv(headers, rows.map((r) => headers.map((h) => r[h]))));
  }
  return ok(c, rows, meta);
}
