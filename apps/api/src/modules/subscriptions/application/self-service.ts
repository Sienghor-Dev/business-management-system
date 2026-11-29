import { BusinessRuleError, NotFoundError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { SubscriptionRepository } from '../infrastructure/subscription-repository';
import { SubscriptionService } from './subscription-service';

/** What a business can do about its own subscription (trials, activation requests). */
export class SubscriptionSelfService {
  constructor(private readonly scope: ServiceScope) {}
  private get repo() {
    return new SubscriptionRepository(this.scope.db);
  }

  async overview() {
    const orgId = this.scope.tenant.organizationId;
    const [catalog, events, modules, requests] = await Promise.all([this.repo.listCatalog({ includeHidden: false }), this.repo.listEvents(orgId), this.repo.listModules(), this.repo.requestsOf(orgId)]);
    return { entitlements: this.scope.tenant.entitlements, catalog, events, modules, requests };
  }

  /** Self-service trial of an add-on (once per plan). */
  async startTrial(planCode: string) {
    const t = this.scope.tenant;
    const plan = await this.repo.findPlanByCode(planCode);
    if (!plan || plan.status !== 'active' || !plan.isPublic) throw new NotFoundError('Plan');
    if (plan.trialDays <= 0) throw new BusinessRuleError('This plan does not offer a free trial');
    if (await this.repo.hasSubscribedTo(t.organizationId, plan.id)) throw new BusinessRuleError('A trial or subscription for this plan already exists. Contact us to activate it.');
    const sub = await new SubscriptionService(this.scope.db).assignPlan(t.organizationId, { planCode: plan.code, status: 'trial', periodMonths: 1 }, { userId: t.userId });
    await audit(this.scope.db, this.scope, { action: 'subscription.trial_started', entityType: 'subscription', entityId: sub.id, summary: `Started ${plan.trialDays}-day trial of ${plan.name}` });
    return sub;
  }

  /** Ask the platform to activate a paid plan (manual billing until a provider is integrated). */
  async requestActivation(input: { planCode: string; note?: string | null }) {
    const t = this.scope.tenant;
    const plan = await this.repo.findPlanByCode(input.planCode);
    if (!plan || plan.status !== 'active') throw new NotFoundError('Plan');
    return this.scope.db.transaction(async (tx) => {
      const row = await new SubscriptionRepository(tx).insertRequest({ organizationId: t.organizationId, planId: plan.id, note: input.note ?? null, requestedBy: t.userId });
      await audit(tx, this.scope, { action: 'subscription.requested', entityType: 'subscription_request', entityId: row.id, summary: `Requested activation of ${plan.name}` });
      return row;
    });
  }
}
