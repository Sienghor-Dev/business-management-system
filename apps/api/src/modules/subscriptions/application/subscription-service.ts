import { BusinessRuleError, ConflictError, NotFoundError } from '@bms/shared';
import type { Database, DbExecutor } from '@bms/database';
import { type tables } from '@bms/database';
import type { SubscriptionStatus } from '../domain/entitlements';
import { nextStatus } from '../domain/entitlements';
import { SubscriptionRepository } from '../infrastructure/subscription-repository';
import { loadEntitlements } from './entitlement-service';
import { getEntitlementChangeHandler } from './ports';
import { logger } from '../../../shared/logger';

export interface Actor {
  userId: string | null;
}

/** Valid manual status transitions (platform administration). */
const TRANSITIONS: Record<SubscriptionStatus, SubscriptionStatus[]> = {
  free: ['cancelled', 'expired'],
  pending: ['trial', 'active', 'cancelled'],
  trial: ['active', 'cancelled', 'expired'],
  active: ['past_due', 'cancelled', 'expired'],
  past_due: ['active', 'grace_period', 'cancelled', 'expired'],
  grace_period: ['active', 'cancelled', 'expired'],
  cancelled: ['active', 'expired'],
  expired: [],
};

/**
 * Give a newly registered business the default (free) plan, inside the onboarding transaction
 * (implements onboarding's `PlanProvisioning` port).
 */
export async function activateDefaultPlan(tx: DbExecutor, organizationId: string, actor: Actor) {
  const repo = new SubscriptionRepository(tx);
  const plan = await repo.findDefaultPlan();
  if (!plan) throw new BusinessRuleError('No default plan is configured. A platform administrator must configure one.');
  const sub = await repo.insertSubscription({
    organizationId,
    planId: plan.id,
    status: 'free',
    currentPeriodStart: new Date(),
    createdBy: actor.userId,
  });
  await repo.recordEvent({ subscriptionId: sub.id, organizationId, eventType: 'created', toStatus: 'free', actorUserId: actor.userId });
  return sub;
}

export class SubscriptionService {
  constructor(private readonly db: Database) {}

  /** Activate (or start a trial of) a plan for an organization — manual billing provider. */
  async assignPlan(
    organizationId: string,
    input: { planCode: string; status: 'trial' | 'active' | 'pending'; periodMonths: number; trialDays?: number; note?: string | null },
    actor: Actor,
  ) {
    return this.db.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      const plan = await repo.findPlanByCode(input.planCode);
      if (!plan || plan.status !== 'active') throw new NotFoundError('Plan');
      const existing = await repo.findLiveSubscription(organizationId, plan.id);
      const now = new Date();
      const trialDays = input.trialDays ?? plan.trialDays;
      if (input.status === 'trial' && trialDays <= 0) throw new BusinessRuleError('This plan does not offer a trial');
      const periodEnd = new Date(now);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + input.periodMonths);
      const values = {
        status: input.status,
        currentPeriodStart: input.status === 'active' ? now : null,
        currentPeriodEnd: input.status === 'active' ? periodEnd : null,
        trialEndsAt: input.status === 'trial' ? new Date(now.getTime() + trialDays * 86400000) : null,
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      } as const;

      let sub;
      if (existing) {
        if (existing.status === input.status && input.status !== 'active') throw new ConflictError(`Subscription is already ${existing.status}`);
        sub = await repo.updateSubscription(existing.id, values);
        await repo.recordEvent({ subscriptionId: sub.id, organizationId, eventType: input.status === 'active' ? 'renewed' : 'status_changed', fromStatus: existing.status, toStatus: input.status, actorUserId: actor.userId, note: input.note ?? null });
      } else {
        sub = await repo.insertSubscription({ organizationId, planId: plan.id, provider: 'manual', createdBy: actor.userId, ...values });
        await repo.recordEvent({ subscriptionId: sub.id, organizationId, eventType: 'created', toStatus: input.status, actorUserId: actor.userId, note: input.note ?? null });
      }
      await this.afterEntitlementChange(tx, organizationId);
      return sub;
    });
  }

  async changeStatus(organizationId: string, subscriptionId: string, input: { status: SubscriptionStatus; note?: string | null; periodEnd?: string }, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      const sub = await repo.findSubscription(organizationId, subscriptionId);
      if (!sub) throw new NotFoundError('Subscription');
      if (!TRANSITIONS[sub.status].includes(input.status)) {
        throw new BusinessRuleError(`Cannot change a ${sub.status} subscription to ${input.status}`);
      }
      const now = new Date();
      const patch: Partial<typeof tables.subscriptions.$inferInsert> = { status: input.status };
      if (input.status === 'cancelled') {
        patch.cancelledAt = now;
        patch.cancelAtPeriodEnd = true;
      }
      if (input.status === 'grace_period') {
        const plan = await repo.findPlanById(sub.planId);
        patch.graceEndsAt = new Date(now.getTime() + (plan?.graceDays ?? 7) * 86400000);
      }
      if (input.status === 'active' && input.periodEnd) patch.currentPeriodEnd = new Date(input.periodEnd);
      const updated = await repo.updateSubscription(sub.id, patch);
      await repo.recordEvent({ subscriptionId: sub.id, organizationId, eventType: 'status_changed', fromStatus: sub.status, toStatus: input.status, actorUserId: actor.userId, note: input.note ?? null });
      await this.afterEntitlementChange(tx, organizationId);
      return updated;
    });
  }

  /** Scheduled job: apply trial expiry, grace periods and cancellations. */
  async applyTimeBasedTransitions(now = new Date()): Promise<number> {
    const rows = await new SubscriptionRepository(this.db).allWithPlans();
    let changed = 0;
    for (const { s, graceDays, planCode, planName } of rows) {
      const next = nextStatus({ ...s, planCode, planName, graceDays }, now);
      if (!next) continue;
      await this.db.transaction(async (tx) => {
        const repo = new SubscriptionRepository(tx);
        await repo.updateSubscription(s.id, { status: next.status, ...(next.graceEndsAt ? { graceEndsAt: next.graceEndsAt } : {}) });
        await repo.recordEvent({ subscriptionId: s.id, organizationId: s.organizationId, eventType: 'auto_transition', fromStatus: s.status, toStatus: next.status });
      });
      changed++;
    }
    if (changed) logger.info('subscriptions_transitioned', { changed });
    return changed;
  }

  private async afterEntitlementChange(tx: DbExecutor, organizationId: string) {
    const entitlements = await loadEntitlements(tx, organizationId);
    await getEntitlementChangeHandler()(tx, organizationId, entitlements);
  }
}
