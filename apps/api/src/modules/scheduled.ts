import type { Database } from '@bms/database';
import { PERMISSIONS, type PermissionCode } from '@bms/contracts';
import { toBusinessDate } from '@bms/shared';
import { SubscriptionService } from './subscriptions/application/subscription-service';
import { loadEntitlements } from './subscriptions/application/entitlement-service';
import { ExpenseService } from './expenses/application/expense-service';
import { organizationForJob, recurringTemplatesDue } from './expenses/infrastructure/recurring-schedule-queries';
import { hasFeature, type TenantContext } from '../shared/context';
import { logger } from '../shared/logger';
import { monitoring } from '../shared/monitoring';

/** Cron trigger entry point (see wrangler.jsonc "triggers"). Each job is isolated so one failure doesn't stop the others. */
export async function runScheduledJobs(db: Database, now = new Date()) {
  try {
    await new SubscriptionService(db).applyTimeBasedTransitions(now);
  } catch (err) {
    logger.error('scheduled_subscriptions_failed', { error: String(err) });
    monitoring.captureJobError('subscriptions', err);
  }
  await generateRecurringExpenses(db, now);
}

/** Create due recurring expenses (pending approval) for entitled businesses, acting as the template's creator. */
async function generateRecurringExpenses(db: Database, now: Date) {
  // UTC+14 is the earliest calendar date on Earth: selecting with it returns every business whose
  // local date may already be due; generateDue then applies each business's own timezone.
  const due = await recurringTemplatesDue(db, toBusinessDate(now, 'Pacific/Kiritimati'));
  for (const { organizationId, createdBy } of due) {
    try {
      const org = await organizationForJob(db, organizationId);
      if (!org || org.status !== 'active' || !createdBy) continue;
      const entitlements = await loadEntitlements(db, organizationId, now);
      const tenant: TenantContext = {
        organizationId, organization: { id: org.id, name: org.name, baseCurrency: org.baseCurrency, timezone: org.timezone, status: org.status },
        userId: createdBy, memberId: 'system', isOwner: false, mustChangePassword: false,
        permissions: new Set(PERMISSIONS.filter((p) => p.code.startsWith('expenses.')).map((p) => p.code as PermissionCode)), entitlements,
      };
      if (!hasFeature(tenant, 'finance.expenses')) continue;
      const r = await new ExpenseService({ db, tenant, meta: { requestId: 'cron', ipAddress: null, userAgent: 'scheduler' } }).generateDue(toBusinessDate(now, org.timezone));
      if (r.created) logger.info('recurring_expenses_generated', { organizationId, created: r.created });
    } catch (err) {
      logger.error('recurring_expenses_failed', { organizationId, error: String(err) });
      monitoring.captureJobError('recurring_expenses', err, organizationId);
    }
  }
}
