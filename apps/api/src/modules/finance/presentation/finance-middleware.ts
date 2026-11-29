import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../../../config/env';
import { hasFeature } from '../../../shared/context';
import { ensureFinanceInitialized } from '../infrastructure/finance-provisioning';
import { FinanceSettingsRepository } from '../infrastructure/finance-settings-repository';

/** Initialize the Finance foundation on first use by an entitled business. */
export const financeReady = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const t = c.get('tenant');
    if (hasFeature(t, 'finance.ledger', 'write') || hasFeature(t, 'payroll.core', 'write') || hasFeature(t, 'tax.engine', 'write')) {
      const db = c.get('db');
      const s = await new FinanceSettingsRepository(db, t.organizationId).get();
      if (!s?.initializedAt) await db.transaction((tx) => ensureFinanceInitialized(tx, { tenant: t }));
    }
    await next();
  });
