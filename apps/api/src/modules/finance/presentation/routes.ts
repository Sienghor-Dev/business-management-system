import { Hono } from 'hono';
import type { AppEnv } from '../../../config/env';
import { ledgerRoutes } from './ledger-routes';
import { closingRoutes } from './closing-routes';

/**
 * Finance's own endpoints: ledger, chart of accounts, journals, periods, closing and statements.
 * Tax, purchasing, cash, expenses, receivables, payroll and attachments mount their own routes in
 * the composition root (modules/routes.ts) — Finance does not own their HTTP surface (audit F-16).
 */
export const financeRoutes = new Hono<AppEnv>().route('/', ledgerRoutes).route('/', closingRoutes);
