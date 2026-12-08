import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import type { EntitlementInputs, SubscriptionFacts, SubscriptionStatus } from '../domain/entitlements';

const { subscriptions, plans, planFeatures, features, planLimits, organizationFeatureOverrides, subscriptionEvents, planPrices, modules } = tables;

export class SubscriptionRepository {
  constructor(private readonly db: DbExecutor) {}

  async loadEntitlementInputs(organizationId: string): Promise<Omit<EntitlementInputs, 'now'>> {
    const subs = await this.db
      .select({
        id: subscriptions.id,
        planId: subscriptions.planId,
        planCode: plans.code,
        planName: plans.name,
        status: subscriptions.status,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        trialEndsAt: subscriptions.trialEndsAt,
        graceEndsAt: subscriptions.graceEndsAt,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.organizationId, organizationId))
      .orderBy(asc(subscriptions.createdAt));

    const planIds = [...new Set(subs.map((s) => s.planId))];
    const pf = planIds.length
      ? await this.db
          .select({ planId: planFeatures.planId, code: features.code })
          .from(planFeatures)
          .innerJoin(features, eq(features.id, planFeatures.featureId))
          .where(inArray(planFeatures.planId, planIds))
      : [];
    const pl = planIds.length ? await this.db.select().from(planLimits).where(inArray(planLimits.planId, planIds)) : [];
    const ov = await this.db
      .select({ featureCode: features.code, mode: organizationFeatureOverrides.mode, expiresAt: organizationFeatureOverrides.expiresAt })
      .from(organizationFeatureOverrides)
      .innerJoin(features, eq(features.id, organizationFeatureOverrides.featureId))
      .where(eq(organizationFeatureOverrides.organizationId, organizationId));

    const planFeatureMap = new Map<string, string[]>();
    for (const r of pf) planFeatureMap.set(r.planId, [...(planFeatureMap.get(r.planId) ?? []), r.code]);
    const planLimitMap = new Map<string, { key: string; value: number | null }[]>();
    for (const r of pl) planLimitMap.set(r.planId, [...(planLimitMap.get(r.planId) ?? []), { key: r.limitKey, value: r.limitValue }]);

    return { subscriptions: subs as SubscriptionFacts[], planFeatures: planFeatureMap, planLimits: planLimitMap, overrides: ov };
  }

  async findDefaultPlan() {
    const [row] = await this.db.select().from(plans).where(and(eq(plans.isDefault, true), eq(plans.status, 'active'))).limit(1);
    return row ?? null;
  }

  async findPlanById(id: string) {
    const [row] = await this.db.select().from(plans).where(eq(plans.id, id)).limit(1);
    return row ?? null;
  }

  async findPlanByCode(code: string) {
    const [row] = await this.db.select().from(plans).where(eq(plans.code, code)).limit(1);
    return row ?? null;
  }

  async findLiveSubscription(organizationId: string, planId: string) {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.organizationId, organizationId),
          eq(subscriptions.planId, planId),
          sql`${subscriptions.status} NOT IN ('cancelled', 'expired')`,
        ),
      )
      .for('update')
      .limit(1);
    return row ?? null;
  }

  async findSubscription(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.organizationId, organizationId)))
      .for('update')
      .limit(1);
    return row ?? null;
  }

  async insertSubscription(values: typeof subscriptions.$inferInsert) {
    const [row] = await this.db.insert(subscriptions).values(values).returning();
    return row!;
  }

  async updateSubscription(id: string, values: Partial<typeof subscriptions.$inferInsert>) {
    const [row] = await this.db.update(subscriptions).set(values).where(eq(subscriptions.id, id)).returning();
    return row!;
  }

  async recordEvent(e: {
    subscriptionId: string;
    organizationId: string;
    eventType: string;
    fromStatus?: SubscriptionStatus | null;
    toStatus?: SubscriptionStatus | null;
    actorUserId?: string | null;
    note?: string | null;
    data?: Record<string, unknown>;
  }) {
    await this.db.insert(subscriptionEvents).values({ ...e, fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null });
  }

  async listEvents(organizationId: string) {
    return this.db
      .select({
        id: subscriptionEvents.id,
        eventType: subscriptionEvents.eventType,
        fromStatus: subscriptionEvents.fromStatus,
        toStatus: subscriptionEvents.toStatus,
        note: subscriptionEvents.note,
        createdAt: subscriptionEvents.createdAt,
        planName: plans.name,
      })
      .from(subscriptionEvents)
      .innerJoin(subscriptions, eq(subscriptions.id, subscriptionEvents.subscriptionId))
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptionEvents.organizationId, organizationId))
      .orderBy(desc(subscriptionEvents.createdAt))
      .limit(100);
  }

  /** Public catalog for the marketplace: plans with features, limits and prices. */
  async listCatalog(options: { includeHidden: boolean }) {
    const planRows = await this.db
      .select()
      .from(plans)
      .where(options.includeHidden ? undefined : and(eq(plans.isPublic, true), eq(plans.status, 'active')))
      .orderBy(asc(plans.sortOrder));
    const ids = planRows.map((p) => p.id);
    if (!ids.length) return [];
    const pf = await this.db
      .select({ planId: planFeatures.planId, code: features.code, name: features.name, moduleCode: modules.code })
      .from(planFeatures)
      .innerJoin(features, eq(features.id, planFeatures.featureId))
      .innerJoin(modules, eq(modules.id, features.moduleId))
      .where(inArray(planFeatures.planId, ids))
      .orderBy(asc(modules.sortOrder), asc(features.name));
    const pl = await this.db.select().from(planLimits).where(inArray(planLimits.planId, ids));
    const pp = await this.db.select().from(planPrices).where(and(inArray(planPrices.planId, ids), eq(planPrices.active, true)));
    return planRows.map((p) => ({
      ...p,
      features: pf.filter((f) => f.planId === p.id).map(({ code, name, moduleCode }) => ({ code, name, moduleCode })),
      limits: Object.fromEntries(pl.filter((l) => l.planId === p.id).map((l) => [l.limitKey, l.limitValue])),
      prices: pp.filter((x) => x.planId === p.id).map(({ id, currency, amount, interval, intervalCount }) => ({ id, currency, amount, interval, intervalCount })),
    }));
  }

  async listModules() {
    const mods = await this.db.select().from(modules).orderBy(asc(modules.sortOrder));
    const feats = await this.db.select().from(features);
    return mods.map((m) => ({ ...m, features: feats.filter((f) => f.moduleId === m.id) }));
  }

  /** Whether the organization ever had a subscription (trial or paid) to a plan. */
  async hasSubscribedTo(organizationId: string, planId: string) {
    const [row] = await this.db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.planId, planId))).limit(1);
    return !!row;
  }

  requestsOf(organizationId: string) {
    return this.db.select().from(tables.subscriptionRequests).where(eq(tables.subscriptionRequests.organizationId, organizationId));
  }

  async insertRequest(values: typeof tables.subscriptionRequests.$inferInsert) {
    const [row] = await this.db.insert(tables.subscriptionRequests).values(values).returning();
    return row!;
  }

  /** Every subscription with its plan (scheduled lifecycle job; platform-wide by design). */
  allWithPlans() {
    return this.db
      .select({ s: subscriptions, graceDays: plans.graceDays, planCode: plans.code, planName: plans.name })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId));
  }
}
