import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { likePattern } from '../../../shared/repository';

type PlanValues = Omit<typeof tables.plans.$inferInsert, 'id'>;

/**
 * Platform-operator data access. Deliberately NOT tenant-scoped: platform
 * admins work across organizations under their own authorization scope
 * (platform_admins), never through a business role.
 */
export class PlatformRepository {
  constructor(private readonly db: DbExecutor) {}

  async audit(values: typeof tables.auditLogs.$inferInsert) {
    await this.db.insert(tables.auditLogs).values(values);
  }

  organizations(search?: string) {
    const where = search ? or(ilike(tables.organizations.name, likePattern(search)), ilike(tables.organizations.slug, likePattern(search))) : undefined;
    return this.db.select().from(tables.organizations).where(where).orderBy(desc(tables.organizations.createdAt)).limit(200);
  }

  subscriptionsOf(organizationIds: string[]) {
    if (!organizationIds.length) return Promise.resolve([]);
    const s = tables.subscriptions;
    return this.db
      .select({ organizationId: s.organizationId, id: s.id, status: s.status, planCode: tables.plans.code, planName: tables.plans.name, currentPeriodEnd: s.currentPeriodEnd, trialEndsAt: s.trialEndsAt })
      .from(s)
      .innerJoin(tables.plans, eq(tables.plans.id, s.planId))
      .where(inArray(s.organizationId, organizationIds));
  }

  memberCounts(organizationIds: string[]) {
    if (!organizationIds.length) return Promise.resolve([]);
    const m = tables.organizationMembers;
    return this.db.select({ organizationId: m.organizationId, n: sql<number>`count(*)::int` }).from(m).where(inArray(m.organizationId, organizationIds)).groupBy(m.organizationId);
  }

  async organization(id: string) {
    const [o] = await this.db.select().from(tables.organizations).where(eq(tables.organizations.id, id));
    return o ?? null;
  }

  subscriptionHistory(organizationId: string) {
    return this.db
      .select({ s: tables.subscriptions, planCode: tables.plans.code, planName: tables.plans.name })
      .from(tables.subscriptions)
      .innerJoin(tables.plans, eq(tables.plans.id, tables.subscriptions.planId))
      .where(eq(tables.subscriptions.organizationId, organizationId))
      .orderBy(desc(tables.subscriptions.createdAt));
  }

  overrides(organizationId: string) {
    const o = tables.organizationFeatureOverrides;
    return this.db
      .select({ id: o.id, featureCode: tables.features.code, mode: o.mode, expiresAt: o.expiresAt, reason: o.reason })
      .from(o)
      .innerJoin(tables.features, eq(tables.features.id, o.featureId))
      .where(eq(o.organizationId, organizationId));
  }

  async setOrganizationStatus(id: string, status: 'active' | 'suspended') {
    const [row] = await this.db.update(tables.organizations).set({ status }).where(eq(tables.organizations.id, id)).returning();
    return row ?? null;
  }

  async featureByCode(code: string) {
    const [f] = await this.db.select().from(tables.features).where(eq(tables.features.code, code));
    return f ?? null;
  }

  featuresByCodes(codes: string[]) {
    if (!codes.length) return Promise.resolve([] as (typeof tables.features.$inferSelect)[]);
    return this.db.select().from(tables.features).where(inArray(tables.features.code, codes));
  }

  async upsertOverride(values: { organizationId: string; featureId: string; mode: 'grant' | 'revoke'; expiresAt: Date | null; reason: string; createdBy: string }) {
    const o = tables.organizationFeatureOverrides;
    const { organizationId: _o, featureId: _f, ...set } = values;
    await this.db.insert(o).values(values).onConflictDoUpdate({ target: [o.organizationId, o.featureId], set });
  }

  async removeOverride(organizationId: string, overrideId: string) {
    const o = tables.organizationFeatureOverrides;
    await this.db.delete(o).where(and(eq(o.id, overrideId), eq(o.organizationId, organizationId)));
  }

  async updateModule(code: string, values: Partial<typeof tables.modules.$inferInsert>) {
    const [row] = await this.db.update(tables.modules).set(values).where(eq(tables.modules.code, code)).returning();
    return row ?? null;
  }

  async clearDefaultPlan() {
    await this.db.update(tables.plans).set({ isDefault: false }).where(eq(tables.plans.isDefault, true));
  }

  async insertPlan(values: PlanValues) {
    const [row] = await this.db.insert(tables.plans).values(values).returning();
    return row!;
  }

  async updatePlan(code: string, values: Partial<PlanValues>) {
    const [row] = await this.db.update(tables.plans).set(values).where(eq(tables.plans.code, code)).returning();
    return row ?? null;
  }

  async hasActiveDefaultPlan() {
    const [p] = await this.db.select({ id: tables.plans.id }).from(tables.plans).where(and(eq(tables.plans.isDefault, true), eq(tables.plans.status, 'active')));
    return !!p;
  }

  /** Replace a plan's features and limits; prices are versioned (old ones deactivated, kept for history). */
  async replacePlanContents(planId: string, featureIds: string[], limits: [string, number | null][], prices: Omit<typeof tables.planPrices.$inferInsert, 'planId'>[]) {
    await this.db.delete(tables.planFeatures).where(eq(tables.planFeatures.planId, planId));
    if (featureIds.length) await this.db.insert(tables.planFeatures).values(featureIds.map((featureId) => ({ planId, featureId })));
    await this.db.delete(tables.planLimits).where(eq(tables.planLimits.planId, planId));
    if (limits.length) await this.db.insert(tables.planLimits).values(limits.map(([limitKey, limitValue]) => ({ planId, limitKey, limitValue })));
    await this.db.update(tables.planPrices).set({ active: false }).where(eq(tables.planPrices.planId, planId));
    if (prices.length) await this.db.insert(tables.planPrices).values(prices.map((p) => ({ ...p, planId })));
  }

  subscriptionRequests() {
    return this.db
      .select({ r: tables.subscriptionRequests, organizationName: tables.organizations.name, planCode: tables.plans.code, planName: tables.plans.name })
      .from(tables.subscriptionRequests)
      .innerJoin(tables.organizations, eq(tables.organizations.id, tables.subscriptionRequests.organizationId))
      .innerJoin(tables.plans, eq(tables.plans.id, tables.subscriptionRequests.planId))
      .orderBy(desc(tables.subscriptionRequests.createdAt))
      .limit(200);
  }

  async planCodeOf(planId: string) {
    const [row] = await this.db.select({ code: tables.plans.code, name: tables.plans.name }).from(tables.plans).where(eq(tables.plans.id, planId));
    return row ?? null;
  }

  async resolveRequest(id: string, values: { status: 'fulfilled' | 'rejected'; resolvedBy: string; resolvedAt: Date }) {
    const [row] = await this.db
      .update(tables.subscriptionRequests)
      .set(values)
      .where(and(eq(tables.subscriptionRequests.id, id), eq(tables.subscriptionRequests.status, 'open')))
      .returning();
    return row ?? null;
  }
}
