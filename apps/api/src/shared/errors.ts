import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { AppError } from '@bms/shared';
import type { AppEnv } from '../config/env';
import { logger } from './logger';
import { monitoring } from './monitoring';

interface PgError {
  code?: string;
  message?: string;
  constraint_name?: string;
  constraint?: string;
  detail?: string;
}

/** Drizzle wraps driver errors ("Failed query: ...") — find the PostgreSQL error underneath. */
export function findPgError(err: unknown): PgError | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof cur === 'object' && cur !== null && 'code' in cur && typeof (cur as PgError).code === 'string' && /^[0-9A-Z]{5}$/.test((cur as PgError).code!)) {
      return cur as PgError;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  products_unique_sku: 'A product with this SKU already exists',
  products_unique_barcode: 'A product with this barcode already exists',
  categories_unique_name: 'A category with this name already exists at this level',
  subscriptions_one_live_per_plan: 'This business already has a live subscription to that plan',
  cash_sessions_one_open_per_cashier: 'You already have an open cash session',
  payroll_runs_one_live_per_period: 'A payroll run already exists for this period',
  expense_categories_unique_name: 'An expense category with this name already exists',
  option_groups_unique_name: 'An option group with this name already exists',
  dining_tables_unique_name: 'A table with this name already exists at this store',
  open_orders_one_per_table: 'This table already has an open bill',
  kitchen_stations_unique_name: 'A station with this name already exists',
};

export function errorResponse(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get('requestId');
  if (err instanceof AppError) {
    if (err.status >= 500) monitoring.captureServerError(c, err);
    return c.json({ error: { code: err.code, message: err.message, details: err.details, requestId } }, err.status as 400);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: { code: err.status === 401 ? 'UNAUTHENTICATED' : 'BAD_REQUEST', message: err.message, requestId } }, err.status);
  }
  const pg = findPgError(err);
  if (pg) {
    const constraint = pg.constraint_name ?? pg.constraint;
    switch (pg.code) {
      case '23505':
        return c.json(
          { error: { code: 'CONFLICT', message: (constraint && CONSTRAINT_MESSAGES[constraint]) ?? 'This record already exists', details: { constraint }, requestId } },
          409,
        );
      case '23503':
        return c.json({ error: { code: 'CONFLICT', message: 'This record is referenced by other records or references a missing record', details: { constraint }, requestId } }, 409);
      case '23514':
        return c.json({ error: { code: 'VALIDATION_ERROR', message: 'A value violates a data rule', details: { constraint }, requestId } }, 422);
      case 'P0001':
        // Raised by integrity triggers: safe, intentional messages.
        return c.json({ error: { code: 'BUSINESS_RULE_VIOLATION', message: pg.message ?? 'Rule violation', requestId } }, 422);
      case '40001':
      case '40P01':
        return c.json({ error: { code: 'CONFLICT', message: 'The operation conflicted with a concurrent change. Please retry.', requestId } }, 409);
    }
  }
  logger.error('unhandled_error', { requestId, error: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : String(err) });
  monitoring.captureServerError(c, err);
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId } }, 500);
}
