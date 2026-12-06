import type { Database } from '@bms/database';
import type { PlanInput } from '@bms/contracts';
import { BusinessRuleError, NotFoundError, ValidationError } from '@bms/shared';
import { loadEntitlements } from '../../subscriptions/application/entitlement-service';
import { SubscriptionService } from '../../subscriptions/application/subscription-service';
import { SubscriptionRepository } from '../../subscriptions/infrastructure/subscription-repository';
import { PlatformRepository } from '../infrastructure/platform-repository';

/** Platform-operator administration (separate authorization scope from business roles). */
export class PlatformService {
  constructor(
    private readonly db: Database,
    private readonly actorUserId: string,
  ) {}
  private get repo() {
    return new PlatformRepository(this.db);
  }

  private log(organizationId: string | null, action: string, summary: string, changes?: Record<string, unknown>) {
    return this.repo.audit({ organizationId, actorUserId: this.actorUserId, action: `platform.${action}`, entityType: 'platform', summary, changes: changes ?? null });
  }

  async listOrganizations(search?: string) {
    const orgs = await this.repo.organizations(search);
    const ids = orgs.map((o) => o.id);
    const [subs, memberCounts] = await Promise.all([this.repo.subscriptionsOf(ids), this.repo.memberCounts(ids)]);
    return orgs.map((o) => ({
      id: o.id, name: o.name, slug: o.slug, status: o.status, createdAt: o.createdAt, baseCurrency: o.baseCurrency,
      members: memberCounts.find((m) => m.organizationId === o.id)?.n ?? 0,
      subscriptions: subs.filter((s) => s.organizationId === o.id),
    }));
  }

  async getOrganization(id: string) {
    const org = await this.repo.organization(id);
    if (!org) throw new NotFoundError('Organization');
    const [subs, overrides, events, entitlements] = await Promise.all([
      this.repo.subscriptionHistory(id),
      this.repo.overrides(id),
      new SubscriptionRepository(this.db).listEvents(id),
      loadEntitlements(this.db, id),
    ]);
    return { organization: org, subscriptions: subs.map((r) => ({ ...r.s, planCode: r.planCode, planName: r.planName })), events, overrides, entitlements };
  }

  async setOrganizationStatus(id: string, status: 'active' | 'suspended', reason: string) {
    const row = await this.repo.setOrganizationStatus(id, status);
    if (!row) throw new NotFoundError('Organization');
    await this.log(id, 'organization_status', `Organization ${status}: ${reason}`);
    return row;
  }

  async setOverride(organizationId: string, input: { featureCode: string; mode: 'grant' | 'revoke'; expiresAt?: string | null; reason: string }) {
    const feature = await this.repo.featureByCode(input.featureCode);
    if (!feature) throw new ValidationError('Unknown feature', [{ path: 'featureCode', message: 'Unknown feature' }]);
    await this.repo.upsertOverride({ organizationId, featureId: feature.id, mode: input.mode, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null, reason: input.reason, createdBy: this.actorUserId });
    await this.log(organizationId, 'feature_override', `${input.mode} ${input.featureCode}: ${input.reason}`);
  }

  async removeOverride(organizationId: string, overrideId: string) {
    await this.repo.removeOverride(organizationId, overrideId);
    await this.log(organizationId, 'feature_override_removed', 'Feature override removed');
  }

  listPlans() {
    return new SubscriptionRepository(this.db).listCatalog({ includeHidden: true });
  }

  listModules() {
    return new SubscriptionRepository(this.db).listModules();
  }

  async updateModule(code: string, input: { name?: string; description?: string | null; status?: 'available' | 'coming_soon' | 'retired'; sortOrder?: number }) {
    const row = await this.repo.updateModule(code, input);
    if (!row) throw new NotFoundError('Module');
    await this.log(null, 'module_updated', `Module ${code} updated`, input);
    return row;
  }

  /** Create or replace a plan with its features, limits and prices. */
  async upsertPlan(input: PlanInput, existingCode?: string) {
    return this.db.transaction(async (tx) => {
      const repo = new PlatformRepository(tx);
      const featureRows = await repo.featuresByCodes(input.features);
      if (featureRows.length !== new Set(input.features).size) throw new ValidationError('Unknown feature code in plan', [{ path: 'features', message: 'Unknown feature' }]);
      if (input.isDefault) await repo.clearDefaultPlan();
      const values = {
        code: input.code, name: input.name, description: input.description ?? null, isDefault: input.isDefault, isPublic: input.isPublic,
        isAddon: input.isAddon, trialDays: input.trialDays, graceDays: input.graceDays, status: input.status, sortOrder: input.sortOrder,
      };
      let planId: string;
      if (existingCode) {
        const row = await repo.updatePlan(existingCode, values);
        if (!row) throw new NotFoundError('Plan');
        planId = row.id;
      } else {
        planId = (await repo.insertPlan(values)).id;
      }
      if (!(await repo.hasActiveDefaultPlan())) throw new BusinessRuleError('Exactly one active plan must be the default plan for new businesses');
      await repo.replacePlanContents(planId, featureRows.map((f) => f.id), Object.entries(input.limits), input.prices);
      await repo.audit({ actorUserId: this.actorUserId, action: 'platform.plan_saved', entityType: 'plan', entityId: planId, summary: `Plan ${input.code} saved`, changes: input as unknown as Record<string, unknown> });
      return { id: planId };
    });
  }

  listRequests() {
    return this.repo.subscriptionRequests();
  }

  /**
   * Approve an activation request in one step: close the request and activate the requested plan
   * (manual billing — call this once payment is received). Closing first makes a double approval
   * fail on the "open" guard instead of extending the subscription twice.
   */
  async approveRequest(id: string, input: { periodMonths: number; note?: string | null }) {
    return this.db.transaction(async (tx) => {
      const repo = new PlatformRepository(tx);
      const req = await repo.resolveRequest(id, { status: 'fulfilled', resolvedBy: this.actorUserId, resolvedAt: new Date() });
      if (!req) throw new NotFoundError('Open request');
      const plan = await repo.planCodeOf(req.planId);
      if (!plan) throw new NotFoundError('Plan');
      const subscription = await new SubscriptionService(tx).assignPlan(
        req.organizationId,
        { planCode: plan.code, status: 'active', periodMonths: input.periodMonths, note: input.note ?? null },
        { userId: this.actorUserId },
      );
      await repo.audit({ organizationId: req.organizationId, actorUserId: this.actorUserId, action: 'platform.request_approved', entityType: 'platform', summary: `Activation request approved: ${plan.name} for ${input.periodMonths} month(s)`, changes: null });
      return { request: req, subscription };
    });
  }

  async resolveRequest(id: string, status: 'fulfilled' | 'rejected') {
    const row = await this.repo.resolveRequest(id, { status, resolvedBy: this.actorUserId, resolvedAt: new Date() });
    if (!row) throw new NotFoundError('Open request');
    await this.log(row.organizationId, 'request_resolved', `Subscription request ${status}`);
    return row;
  }
}
